import { DBOS } from '@dbos-inc/dbos-sdk';
import { Machines, midnightTheme, start } from '@hotmeshio/long-tail';
import { configureLongTail, startExecutorTakeover, type TakeoverEvent } from '@hotmeshio/long-tail-dbos';
import { dbosProvider } from '@hotmeshio/long-tail-dbos/provider';

import { fleetRegistry } from './activities/machines/fleet';
import { registerLiner } from './activities/materials/glue';
import { defineMachine } from './floor/machine-request';
import { configureIntake, fleetGovernors, siteBrokers } from './brokers';
import { mqttPublish } from './brokers/conveyor';
import { configureTrials } from './activities/trials/program';
import { dbosRuns } from './brokers/cloud-intake';
import {
  WORKER_QUEUES, accountRegistry, people, roleRegistry, roles, scanSchemes, search, seedPeople, workers, workflowConnection,
} from './config';
import { SITE_DOMAIN } from './config/domain';
import { siteFleets } from './fleets';
import { gantryHandlers } from './handlers/gantry';
import { materialHandlers } from './handlers/materials';
import { plateHandlers } from './handlers/plates';
import { HttpCloudClient, configureCloud } from './lib/cloud-client';
import { migrateDbos } from './lib/dbos-migrate';
import { log } from './lib/logger';
import { zebraTransport } from './lib/zebra-transport';
import { SITE_LOOKUPS } from './knowledge';
import { dbosSystemDatabaseUrl, loadConfig } from './modules/config';
import { FLEET, LOG_EVENTS, PLATFORM_ROLES } from './modules/constants';
import { BAG_LABEL } from './modules/manual-line';
import { startAssetServer } from './services/asset-server';
import { publishLookups } from './services/publish-lookups';
import { registerFloorLiners } from './services/floor-liners';
import { floorMachines, provisionFloor } from './services/provision-floor';
import { retireStaleAccounts, retireStaleFleets, retireStaleRoles } from './services/retire-stale';
import { holdTwinRestarts, provisionMachineWorkflow, salesOrderPipelineWorkflow } from './workflows';

try { require('dotenv/config'); } catch { /* env comes from the platform */ }

const SHUTDOWN_GRACE_MS = 8000;

/** What each takeover event logs as. */
const TAKEOVER_LOG = {
  'took-over': LOG_EVENTS.DBOS_TOOK_OVER,
  'duplicate-executor': LOG_EVENTS.DBOS_DUPLICATE_EXECUTOR,
  'heartbeat-failed': LOG_EVENTS.DBOS_HEARTBEAT_FAILED,
  'sweep-failed': LOG_EVENTS.DBOS_TAKEOVER_FAILED,
  'resumed-lost': LOG_EVENTS.DBOS_RESUMED_LOST,
  'lost-runs-failed': LOG_EVENTS.DBOS_LOST_RUNS_FAILED,
} as const satisfies Record<TakeoverEvent['kind'], string>;
const TRIAL_CLIENT = 'trial-programs';

async function main(): Promise<void> {
  // 1. Settings. The fleets are declared as machines are provisioned.
  const config = loadConfig();
  const root = process.env.MACHINE_TOPIC_ROOT || Machines.DEFAULT_TOPIC_ROOT;
  const systemDatabaseUrl = dbosSystemDatabaseUrl(config);
  const { admin, database, jwtSecret, nats } = config;
  const brokers = siteBrokers(config);
  const fleets = siteFleets({ siteId: config.siteId, root, timezone: config.line.timezone }, fleetGovernors(config));

  // 2. DBOS system tables, then the provider Long Tail resolves waits through
  await migrateDbos(systemDatabaseUrl, database);
  const provider = await dbosProvider({ systemDatabaseUrl });

  // 3. Long Tail: dashboard, queues, brokers, and one gateway per fleet
  const lt = await start({
    database,
    server: { port: config.port },
    ...(jwtSecret ? { auth: { secret: jwtSecret } } : {}),
    ...(admin.password ? { seed: { admin: { externalId: admin.user, email: admin.email, password: admin.password } } } : {}),
    ...(nats ? { events: { nats } } : {}),
    durable: { provider },
    configSource: 'code',
    roles,
    scanSchemes,
    features: { scanCodes: true },
    labels: { transports: { [BAG_LABEL.TRANSPORT]: zebraTransport() } },
    search,
    workers,
    brokers,
    machines: { fleets, handlers: { ...plateHandlers, ...materialHandlers, ...gantryHandlers } },
    mcp: { domainDictionary: SITE_DOMAIN },
    branding: { themes: [midnightTheme] },
  });
  configureLongTail(await workflowConnection());
  log(LOG_EVENTS.PEOPLE_SEEDED, { ...await seedPeople(config.people.password) });
  log(LOG_EVENTS.LOOKUPS_PUBLISHED, { editions: await publishLookups(SITE_LOOKUPS) });

  // 4. The cloud this site takes work from
  const cloud = new HttpCloudClient({
    url: config.cloud.url,
    credentials: config.cloud.credentials,
    retry: config.cloud.retry,
    timeoutMs: config.cloud.timeoutMs,
  });
  configureCloud(cloud);

  // 5. DBOS: claim this node's executor (refused while another live process holds it), recover its runs,
  // run new ones, and take over the runs of any node that has stopped
  const takeover = await startExecutorTakeover({
    systemDatabaseUrl,
    executorId: config.dbos.executorId,
    applicationVersion: config.dbos.appVersion,
    onEvent: ({ kind, ...detail }) => log(TAKEOVER_LOG[kind], detail),
  });
  DBOS.setConfig({
    name: config.dbos.name,
    systemDatabaseUrl,
    executorID: config.dbos.executorId,
    applicationVersion: config.dbos.appVersion,
    runAdminServer: false,
  });
  await DBOS.launch();
  for (const queue of WORKER_QUEUES) await DBOS.registerQueue(queue);
  log(LOG_EVENTS.DBOS_LAUNCHED, { executorId: config.dbos.executorId, appVersion: config.dbos.appVersion });

  // 6. Staged files, served to the machines on the LAN
  const assets = await startAssetServer(config.assets.workDir, config.assets.port);
  log(LOG_EVENTS.ASSETS_SERVING, { port: assets.port, workDir: config.assets.workDir });

  // 7. The floor's machines, each with its twin, before any order moves
  if (config.floor) {
    log(LOG_EVENTS.FLEETS_RETIRED, { fleets: await retireStaleFleets(Object.values(FLEET), fleetRegistry()) });
    const declaredRoles = [...PLATFORM_ROLES, ...roles.map((entry) => entry.role)];
    const declared = { siteId: config.siteId, fleets: Object.values(FLEET), roles: declaredRoles, people: people.map((person) => person.externalId) };
    log(LOG_EVENTS.ACCOUNTS_RETIRED, { ...await retireStaleAccounts(declared, accountRegistry) });
    log(LOG_EVENTS.ROLES_RETIRED, { ...await retireStaleRoles(declaredRoles, roleRegistry) });
    const machines = await provisionFloor(floorMachines(config.floor), provisionMachineWorkflow);
    log(LOG_EVENTS.FLOOR_PROVISIONED, { floor: config.floor, machines });
    // The mock floor has no glue prep station, so the site registers each gluing station's liner itself
    log(LOG_EVENTS.FLOOR_LINERS_REGISTERED, { liners: await registerFloorLiners(floorMachines(config.floor).map(defineMachine), registerLiner) });
  }

  // 8. Trials publish their programs to the mock floor's machines
  if (config.conveyor) {
    const link = new Machines.MqttMachineLink(config.conveyor.mqtt);
    configureTrials({ siteId: config.siteId, publish: mqttPublish(config, link, TRIAL_CLIENT) });
  }

  // 9. Intake: the broker claims cloud sales orders and starts a run for each
  configureIntake({
    cloud,
    runs: dbosRuns(salesOrderPipelineWorkflow),
    role: config.intake.role,
    batch: config.intake.batch,
    claimMinutes: config.intake.claimMinutes,
    workDir: config.assets.workDir,
    downloadTimeoutMs: config.cloud.downloadTimeoutMs,
  });
  log(LOG_EVENTS.INTAKE_STARTED, { role: config.intake.role });
  log(LOG_EVENTS.SITE_STARTED, { port: config.port, siteId: config.siteId, brokers: brokers.map((broker) => broker.name) });

  // 10. Stop taking work, then close in reverse order
  const closers: Array<[string, () => Promise<unknown> | unknown]> = [
    ['assets', () => assets.close()],
    // DBOS stops running this node's workflows before its heartbeat goes, so no live node resumes one still running here.
    ['dbos', () => DBOS.shutdown()],
    ['takeover', () => takeover.stop()],
    ['long-tail', () => lt.shutdown()],
    ['provider', () => provider.close()],
  ];
  let stopping = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (stopping) return;
    stopping = true;
    holdTwinRestarts();
    setTimeout(() => process.exit(0), SHUTDOWN_GRACE_MS).unref();
    for (const [name, close] of closers) {
      try {
        await close();
      } catch (err) {
        log(LOG_EVENTS.SHUTDOWN_ERROR, { closing: name, error: err instanceof Error ? err.message : String(err) });
      }
    }
    log(LOG_EVENTS.SITE_STOPPED, { signal });
    process.exit(0);
  };
  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  log(LOG_EVENTS.FATAL, { error: err instanceof Error ? err.stack : String(err) });
  process.exit(1);
});
