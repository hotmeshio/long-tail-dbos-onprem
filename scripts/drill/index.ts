/**
 * The failover drill. On the three-node drill stack it runs trials while it
 * injects one fault at a time, then checks the site rode it out: every trial
 * shipped soon after, no unit printed twice, no person was called to a machine that
 * stayed reachable, and every run has a live node. Run it on purpose (docs/drill.md); it
 * is no part of `npm test`.
 *
 *   npm run drill -- --list
 *   npm run drill -- kill-node pg-restart
 *   npm run drill -- all --out drill.json
 */

import { writeFileSync } from 'node:fs';

import { POWER, powerTopic } from '../../mock/power';
import { tutorialMachines } from '../../src/floor/tutorial-floor';
import { requestApi } from '../../src/lib/api-request';
import { signIn } from '../../src/lib/floor-client';
import { FLEET } from '../../src/modules/constants';
import { FAULTS, executorOf, type DrillRun, type Fault } from './faults';
import { LeadershipMonitor } from './monitor';
import { PresenceWatch } from './presence';
import { SiteDb } from './probes';
import { type Check, type FaultReport, passed, printReport, printSummary } from './report';
import { APP_NODES, NATS_NODES, POSTGRES, Stack, type AppNode } from './stack';

const SITE_ID = process.env.SITE_ID || 'site-1';
const TOPIC_ROOT = 'line/v1';
const DATABASE_URL = process.env.DRILL_DATABASE_URL || `postgres://postgres:password@localhost:${process.env.POSTGRES_HOST_PORT || 5437}/longtail`;
const ADMIN = { username: process.env.LT_ADMIN_USER || 'superadmin', password: process.env.LT_ADMIN_PASSWORD || 'l0ngt@1l' };
const TRIAL_FLAVORS = ['golden', 'manual-golden'];
const TRIAL_DEADLINE_MINUTES = 20;
/** Trials finish this soon after a fault, well inside the print timeout, so a unit left waiting on it fails the drill. */
const TRIALS_WITHIN_MINUTES = 5;
/** long-tail-dbos's default: a node whose beat is older than this is dead. */
const STALE_SECONDS = 60;
const FRESH_SECONDS = 15;
const POLL_MS = 500;
const PRINTERS = tutorialMachines.filter((m) => m.fleetId === FLEET.PRINTER).map((m) => ({ machineId: m.machineId, serial: m.serialNumber ?? m.machineId }));
const NODES = Object.keys(APP_NODES) as AppNode[];

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function until(label: string, check: () => Promise<boolean>, timeoutMs: number): Promise<number> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await check().catch(() => false)) return Date.now() - started;
    await sleep(POLL_MS);
  }
  throw new Error(`timed out after ${Math.round(timeoutMs / 1000)} s waiting for ${label}`);
}

/** The site's API through whichever node answers. */
async function siteApi(stack: Stack): Promise<{ baseUrl: string; token: string }> {
  for (const node of NODES) {
    try {
      const baseUrl = `http://${await stack.hostPort(node, 3000)}`;
      return { baseUrl, token: await signIn(baseUrl, ADMIN) };
    } catch {
      /* the next node */
    }
  }
  throw new Error('no node of the site answers');
}

async function startTrial(stack: Stack, flavor: string): Promise<string> {
  const { baseUrl, token } = await siteApi(stack);
  const started = await requestApi<{ workflowId: string }>(baseUrl, { method: 'POST', path: '/api/workflows/floorTrial/invoke', token, body: { data: { flavor, deadlineMinutes: TRIAL_DEADLINE_MINUTES } } });
  return started.workflowId;
}

/** Each take-over a node logged since a moment. */
async function takeovers(stack: Stack, since: Date, t0: number) {
  const taken: { node: AppNode; afterSec: number; executors: string[]; workflows: number }[] = [];
  for (const node of NODES) {
    for (const line of await stack.logs(node, since)) {
      if (line.event !== 'site.dbos.took_over') continue;
      taken.push({ node, afterSec: Math.round((Date.parse(String(line.at)) - t0) / 1000), executors: line.executors as string[], workflows: Number(line.workflows) });
    }
  }
  return taken;
}

/** Undo whatever a failed fault left behind, so the next one starts whole. */
async function restore(stack: Stack, presence: PresenceWatch): Promise<void> {
  const quietly = (step: Promise<unknown>) => step.catch(() => undefined);
  await quietly(stack.unpause(POSTGRES));
  await quietly(stack.start(POSTGRES));
  for (const node of [...NODES, ...NATS_NODES]) {
    await quietly(stack.connect(node));
    await quietly(stack.start(node));
  }
  for (const printer of PRINTERS) await quietly(presence.publish(powerTopic(SITE_ID, printer.machineId), POWER.ON));
}

async function drill(fault: Fault, stack: Stack, db: SiteDb, presence: PresenceWatch, fleets: string[]): Promise<FaultReport> {
  const report: FaultReport = { fault: fault.name, about: fault.about, metrics: {}, checks: [] };
  const down = new Set<AppNode>();
  const monitor = new LeadershipMonitor(stack, db, SITE_ID, fleets, down);
  const serials = (machineIds: string[] = []) => PRINTERS.filter((p) => machineIds.includes(p.machineId)).map((p) => p.serial);
  const healthy = async (node: AppNode) => {
    await until(`${node} to serve`, async () => {
      const baseUrl = `http://${await stack.hostPort(node, 3000)}`;
      const health = await fetch(`${baseUrl}/health`).catch(() => null);
      return !!health?.ok && (await db.beating(executorOf(SITE_ID, node), FRESH_SECONDS)) && presence.allUp(PRINTERS.map((p) => p.serial));
    }, 300_000);
  };
  try {
    // 1. A whole site: every node serving, every printer up and idle, no trial running
    for (const node of NODES) await healthy(node);
    await until('trials already running to finish', async () => (await db.trialsRunning()) === 0, (TRIAL_DEADLINE_MINUTES + 2) * 60_000);
    // A printer still holding an earlier run's plate would stall a trial for a reason no fault caused
    await until('every printer to idle', async () => (await db.printersIdle(PRINTERS.map((p) => p.machineId))) === PRINTERS.length, 120_000);
    const leader = await monitor.leaderOf(FLEET.PRINTER);
    if (!leader) throw new Error('no node leads the printers');
    report.leader = `${leader} (${executorOf(SITE_ID, leader)})`;

    // 2. Trials, and a print in flight
    const since = await db.now();
    const trialIds = fault.trials ? await Promise.all(TRIAL_FLAVORS.map((flavor) => startTrial(stack, flavor))) : [];
    if (fault.trials) await until('a print in flight', async () => (await db.printsInFlight(since)) > 0, 300_000);

    // 3. The fault, played and healed
    const runsAtFault = await db.pendingOf(executorOf(SITE_ID, leader));
    report.metrics['runs on the leader at fault'] = runsAtFault;
    const faultAt = new Date();
    const t0 = Date.now();
    monitor.start();
    const run: DrillRun = {
      stack, db, presence, siteId: SITE_ID, leader, down, until, sleep, healthy,
      power: (machineId, on) => presence.publish(powerTopic(SITE_ID, machineId), on ? POWER.ON : POWER.OFF),
      note: (line) => console.log(`  ${fault.name}: ${line}`),
    };
    Object.assign(report.metrics, await fault.play(run));

    // 4. The trials finish, and no run is left without a live node
    if (fault.trials) {
      await until('the trials to finish', async () => (await db.trials(trialIds)).filter((r) => r.status !== 'pending').length === trialIds.length, (TRIAL_DEADLINE_MINUTES + 2) * 60_000);
      report.metrics['trials finished after fault (min)'] = +((Date.now() - t0) / 60_000).toFixed(1);
    }
    await until('every run to have a live node', async () => (await db.orphaned(STALE_SECONDS)).length === 0, 150_000).catch(() => undefined);
    monitor.stop();

    // 5. The numbers, then the checks
    const gap = monitor.longestGap();
    const printerGap = presence.longestDown(t0, serials(fault.expect.offline));
    const taken = await takeovers(stack, faultAt, t0);
    report.metrics['leadership gap (s)'] = gap ? `${(gap.ms / 1000).toFixed(1)} (${gap.fleet})` : 0;
    report.metrics['longest printer down (s)'] = printerGap ? `${(printerGap.ms / 1000).toFixed(1)} (${printerGap.device})` : 0;
    report.metrics.takeovers = taken.map((t) => `${t.node} took ${t.workflows} from ${t.executors.join(', ')} at +${t.afterSec} s`).join('; ') || 'none';
    const allowed = fault.expect.offline ?? [];
    const flaps = (await db.offlineStates(since)).filter((s) => !allowed.includes(s.machine));
    report.metrics['offline state flaps'] = flaps.length ? `${flaps.length}, longest ${Math.max(...flaps.map((f) => f.ms))} ms` : 0;

    const checks: Check[] = [];
    if (fault.trials) {
      const shipped = (await db.trials(trialIds)).filter((r) => r.completed).length;
      checks.push({ name: 'every trial shipped', pass: shipped === trialIds.length, detail: `${shipped}/${trialIds.length}` });
      const took = Number(report.metrics['trials finished after fault (min)']);
      checks.push({ name: `the trials finished within ${TRIALS_WITHIN_MINUTES} min of the fault`, pass: took <= TRIALS_WITHIN_MINUTES, detail: `${took} min` });
    }
    const twice = await db.duplicatePrints(since);
    checks.push({ name: 'no unit printed twice', pass: twice.length === 0, detail: twice.map((d) => `${d.unitId} attempt ${d.attempt}: ${d.jobs} jobs`).join(', ') || undefined });
    const offline = await db.calledOffline(since);
    checks.push({
      name: allowed.length ? `a person was called to ${allowed.join(', ')} only` : 'no person was called to an offline machine',
      pass: offline.every((m) => allowed.includes(m)) && allowed.every((m) => offline.includes(m)),
      detail: offline.join(', ') || undefined,
    });
    const orphaned = await db.orphaned(STALE_SECONDS);
    checks.push({ name: 'every pending run has a live node', pass: orphaned.length === 0, detail: orphaned.map((o) => `${o.workflows} on ${o.executorId}`).join(', ') || undefined });
    if (fault.expect.takeover) {
      const moved = taken.some((t) => t.executors.includes(executorOf(SITE_ID, leader)));
      checks.push({ name: "the stopped node's runs moved to a live node", pass: runsAtFault === 0 || moved, detail: runsAtFault === 0 ? 'it held none' : undefined });
    }
    if (fault.expect.noTakeover) checks.push({ name: 'no run changed node', pass: taken.length === 0 });
    const within = fault.expect.leadWithinSec;
    if (within !== undefined) checks.push({ name: `every fleet led by a live node within ${within} s`, pass: (gap?.ms ?? 0) <= within * 1000 && monitor.unled().length === 0 });
    report.checks = checks;
  } catch (err) {
    report.error = err instanceof Error ? err.message : String(err);
    await restore(stack, presence);
  } finally {
    monitor.stop();
  }
  return report;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes('--list') || !args.length) {
    for (const f of FAULTS) console.log(`${f.name.padEnd(20)} ${f.about}`);
    return;
  }
  const out = args.includes('--out') ? args[args.indexOf('--out') + 1] : undefined;
  const names = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--out');
  const chosen = names.includes('all') ? FAULTS : names.map((name) => FAULTS.find((f) => f.name === name) ?? (() => { throw new Error(`no fault ${name}; --list shows them`); })());

  const stack = new Stack();
  const db = new SiteDb(DATABASE_URL);
  const presence = new PresenceWatch();
  const brokers = await Promise.all(NATS_NODES.map(async (n) => `mqtt://${await stack.hostPort(n, 1883)}`));
  await presence.start(brokers, TOPIC_ROOT, SITE_ID, FLEET.PRINTER);
  const fleets = await db.fleets(SITE_ID);

  const reports: FaultReport[] = [];
  for (const fault of chosen) {
    console.log(`${fault.name}: ${fault.about}`);
    const report = await drill(fault, stack, db, presence, fleets);
    printReport(report);
    reports.push(report);
  }
  printSummary(reports);
  if (out) writeFileSync(out, `${JSON.stringify({ at: new Date().toISOString(), reports }, null, 2)}\n`);
  await presence.stop();
  await db.close();
  process.exitCode = reports.every(passed) ? 0 : 1;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
