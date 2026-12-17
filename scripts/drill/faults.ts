import type { PresenceWatch } from './presence';
import type { SiteDb } from './probes';
import { APP_NODES, NATS_NODES, POSTGRES, compose, docker, type AppNode, type Stack } from './stack';

/** What a fault sees of the run: the stack, the site, and who leads. */
export interface DrillRun {
  stack: Stack;
  db: SiteDb;
  presence: PresenceWatch;
  siteId: string;
  /** The node leading the printer fleet, its gateway and its connector, as the fault starts. */
  leader: AppNode;
  /** Nodes the fault has taken away; leadership they hold does not count. */
  down: Set<AppNode>;
  /** Wait until a check passes; the ms it took. Throws after `timeoutMs`. */
  until(label: string, check: () => Promise<boolean>, timeoutMs: number): Promise<number>;
  sleep(ms: number): Promise<void>;
  /** Turn a mock machine's power on or off. */
  power(machineId: string, on: boolean): Promise<void>;
  /** A node is serving again: healthy, beating, and every printer reads up. */
  healthy(node: AppNode): Promise<void>;
  note(line: string): void;
}

export interface Expectation {
  /** Leadership of every fleet is back on a live node within this many seconds. */
  leadWithinSec?: number;
  /** A dead node's pending runs move to a live node. */
  takeover?: boolean;
  /** No run changes executor: the fault must not read as a dead node. */
  noTakeover?: boolean;
  /** The machines allowed to go offline; none by default. */
  offline?: string[];
}

export interface Fault {
  name: string;
  about: string;
  /** Run two trials, one per line, across the fault and check they ship. */
  trials: boolean;
  expect: Expectation;
  /** Inject the fault and heal it; returns extra numbers for the report. */
  play(run: DrillRun): Promise<Record<string, string | number>>;
}

export const executorOf = (siteId: string, node: AppNode) => `${siteId}-${APP_NODES[node]}`;

const TAKEOVER_WAIT_MS = 180_000;
/** How long Postgres is gone when its machine dies, as Patroni promotes a replica (its TTL is 30 s by default). */
const PROMOTION_MS = 20_000;
const IDLE_PRINTER = { machineId: 'p1s-08', serial: 'PRN-008' } as const;

/** Wait until the node's pending runs have moved, then bring it back. */
async function awaitTakeover(run: DrillRun, node: AppNode): Promise<number> {
  return run.until(`runs of ${executorOf(run.siteId, node)} to move`, async () => (await run.db.pendingOf(executorOf(run.siteId, node))) === 0, TAKEOVER_WAIT_MS);
}

async function bringBack(run: DrillRun, node: AppNode): Promise<void> {
  await run.stack.start(node);
  await run.healthy(node);
  run.down.delete(node);
}

export const FAULTS: Fault[] = [
  {
    name: 'kill-node',
    about: 'SIGKILL the node leading the printers, mid-print',
    trials: true,
    expect: { leadWithinSec: 30, takeover: true },
    async play(run) {
      run.down.add(run.leader);
      await run.stack.kill(run.leader);
      const moved = await awaitTakeover(run, run.leader);
      await bringBack(run, run.leader);
      return { 'runs moved after (s)': Math.round(moved / 1000) };
    },
  },
  {
    name: 'power-loss',
    about: 'Cut the leading node off the network, then kill it: it dies without closing a connection',
    trials: true,
    expect: { leadWithinSec: 60, takeover: true },
    async play(run) {
      run.down.add(run.leader);
      await run.stack.disconnect(run.leader);
      await run.stack.kill(run.leader);
      const moved = await awaitTakeover(run, run.leader).catch(() => TAKEOVER_WAIT_MS);
      await run.stack.connect(run.leader);
      await bringBack(run, run.leader);
      return { 'runs moved after (s)': Math.round(moved / 1000) };
    },
  },
  {
    name: 'partition',
    about: 'Cut the leading node off the network for 90 s while it keeps running, then reconnect it',
    trials: true,
    expect: { leadWithinSec: 60, takeover: true },
    async play(run) {
      run.down.add(run.leader);
      await run.stack.disconnect(run.leader);
      await run.sleep(90_000);
      await run.stack.connect(run.leader);
      await run.healthy(run.leader);
      run.down.delete(run.leader);
      return {};
    },
  },
  {
    name: 'rolling-restart',
    about: 'Restart each node in turn with a graceful stop, as a deploy does; a stopped node hands its runs to a live one',
    trials: true,
    expect: { leadWithinSec: 30 },
    async play(run) {
      const took: Record<string, number> = {};
      for (const node of Object.keys(APP_NODES) as AppNode[]) {
        const started = Date.now();
        run.down.add(node);
        await run.stack.restart(node);
        await run.healthy(node);
        run.down.delete(node);
        took[`${node} back after (s)`] = Math.round((Date.now() - started) / 1000);
      }
      return took;
    },
  },
  {
    name: 'box-loss',
    about: 'A whole machine loses power: SIGKILL the node leading the printers, the NATS node every client tries first, and Postgres, which starts again 20 s later as a promoted replica would',
    trials: true,
    expect: { leadWithinSec: 60, takeover: true },
    async play(run) {
      run.down.add(run.leader);
      await Promise.all([run.stack.kill(run.leader), run.stack.kill(NATS_NODES[0]), run.stack.kill(POSTGRES)]);
      await run.sleep(PROMOTION_MS);
      await run.stack.start(POSTGRES);
      const moved = await awaitTakeover(run, run.leader);
      await run.stack.start(NATS_NODES[0]);
      await bringBack(run, run.leader);
      return { 'runs moved after (s)': Math.round(moved / 1000) };
    },
  },
  {
    name: 'nats-node',
    about: 'Kill one node of the NATS cluster, the first in every client\'s list, for 60 s',
    trials: true,
    expect: { leadWithinSec: 5 },
    async play(run) {
      await run.stack.kill(NATS_NODES[0]);
      await run.sleep(60_000);
      await run.stack.start(NATS_NODES[0]);
      return {};
    },
  },
  ...[30, 90].map((seconds): Fault => ({
    name: `pg-pause-${seconds}`,
    about: `Freeze Postgres for ${seconds} s: every connection hangs, none drops`,
    trials: true,
    expect: { leadWithinSec: seconds + 30, noTakeover: true },
    async play(run) {
      await run.stack.pause(POSTGRES);
      await run.sleep(seconds * 1000);
      await run.stack.unpause(POSTGRES);
      return {};
    },
  })),
  {
    name: 'pg-restart',
    about: 'Restart Postgres: every connection and every advisory lock drops, as in a failover',
    trials: true,
    expect: { leadWithinSec: 60, noTakeover: true },
    async play(run) {
      await run.stack.restart(POSTGRES);
      return {};
    },
  },
  {
    name: 'printer-power',
    about: `Switch printer ${IDLE_PRINTER.machineId} off for 90 s, then on`,
    trials: false,
    expect: { offline: [IDLE_PRINTER.machineId] },
    async play(run) {
      const since = Date.now();
      await run.power(IDLE_PRINTER.machineId, false);
      const seenDown = await run.until('the connector to mark it down', async () => !run.presence.isUp(IDLE_PRINTER.serial), 60_000);
      await run.sleep(90_000);
      await run.power(IDLE_PRINTER.machineId, true);
      const seenUp = await run.until('the connector to mark it up', async () => run.presence.isUp(IDLE_PRINTER.serial), 60_000);
      // Its twin leaves offline by itself once the printer reports again.
      const idle = await run.until('its twin to read idle', async () => (await run.db.stateOf(IDLE_PRINTER.machineId)) === 'idling', 60_000);
      const others = run.presence.longestDown(since, [IDLE_PRINTER.serial]);
      return {
        'read down after (s)': +(seenDown / 1000).toFixed(1),
        'read up after power on (s)': +(seenUp / 1000).toFixed(1),
        'twin idle after power on (s)': +((seenUp + idle) / 1000).toFixed(1),
        'other printers down (ms)': others?.ms ?? 0,
      };
    },
  },
  {
    name: 'duplicate-executor',
    about: 'Start a fourth process under the leading node\'s executor id',
    trials: false,
    expect: {},
    async play(run) {
      const name = `drill-duplicate-${process.pid}`;
      await compose('run', '-d', '--no-deps', '--name', name, '-e', `NODE_ID=${APP_NODES[run.leader]}`, 'app-2');
      const exited = await run.until('the duplicate to refuse to start', async () => (await docker('inspect', '-f', '{{.State.Running}}', name)) === 'false', 120_000);
      const code = Number(await docker('inspect', '-f', '{{.State.ExitCode}}', name));
      const logs = await docker('logs', name).catch(() => '');
      await docker('rm', '-f', name).catch(() => undefined);
      // At start the claim throws, so the refusal reads in the fatal line; a duplicate seen later logs its own event.
      const refused = logs.includes('is running on another node') || logs.includes('site.dbos.duplicate_executor');
      if (!refused || code === 0) throw new Error(`the duplicate of ${executorOf(run.siteId, run.leader)} was not refused (exit ${code})`);
      return { 'refused after (s)': Math.round(exited / 1000), 'exit code': code };
    },
  },
];
