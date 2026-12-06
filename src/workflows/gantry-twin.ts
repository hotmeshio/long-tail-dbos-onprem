import { DBOS } from '@dbos-inc/dbos-sdk';
import { Machines } from '@hotmeshio/long-tail';
import { conditional } from '@hotmeshio/long-tail-dbos';

import * as needActivities from '../activities/needs';
import { proxySteps } from '../lib/durable';
import { GANTRY_OP, GANTRY_STATE, OFFLINE_CODE, OUTCOME, ROLE, ROW_TYPE, STOP_KIND, WORKFLOW, twinWorkflowId } from '../modules/constants';
import { nextGantryState, type GantryState, type GantryStopJob, type GantryTwinState, type GantryWake } from './gantry-states';
import { registerTwin } from './twin-restart';
import { ALARM, ALARM_ITEM, OFFLINE, PRESENCE_ITEM, RECONNECT, wakeKind, type WatchWake } from './twin-watch';

const { resolveNeedAs } = proxySteps(needActivities);

const STATES_PER_RUN = Number(process.env.TWIN_STATES_PER_RUN ?? 50);
const WAIT_WATCH = '2d';
const SERVICE_TIMEOUT = '7d';

export interface GantryTwinInput {
  siteId: string;
  fleetId: string;
  machineId: string;
  serialNumber: string;
  botExternalId: string;
  position: number;
  moveTimeout: string;
  generation?: number;
  state?: GantryState;
  stop?: GantryStopJob | null;
  code?: string | null;
}

const targetOf = (input: GantryTwinInput) =>
  Machines.targetOf({ siteId: input.siteId, fleetId: input.fleetId, machineId: input.machineId, role: ROLE.GANTRY });

/** A free gantry offers itself to the printers that need a visit. */
async function awaitStop(key: string, input: GantryTwinInput, twin: GantryTwinState): Promise<GantryWake> {
  const row = Machines.machineWatch(targetOf(input), { take: { alarm: ALARM_ITEM }, until: { any: [ALARM, OFFLINE] } }, 'The gantry is free.');
  const wake = await conditional<WatchWake & Partial<GantryStopJob>>(key, {
    ...row,
    subtype: GANTRY_STATE.WAITING,
    metadata: {
      ...row.metadata,
      serialNumber: input.serialNumber,
      signalKey: key,
      botExternalId: input.botExternalId,
      position: twin.position,
    },
    signalKey: key,
    accumulate: {},
    timeout: WAIT_WATCH,
  });
  const kind = wakeKind(wake);
  if (kind === 'cancelled') return { kind: 'stop' };
  if (kind === 'timeout' || !wake) return { kind: 'again' };
  if (kind === 'offline') return { kind: 'offline' };
  if (kind !== 'bound') return { kind: 'trouble' };
  const { needId, serialNumber, machineId, position, kind: stopKind } = wake as Partial<GantryStopJob>;
  if (!needId || !serialNumber || !machineId || position === undefined || !stopKind) return { kind: 'again' };
  return {
    kind: 'bound',
    stop: {
      needId, serialNumber, machineId, position,
      kind: stopKind,
      reload: Boolean(wake.reload),
      plateSerial: wake.plateSerial ?? null,
      orderId: wake.orderId ?? null,
    },
  };
}

/** A gantry that went offline waits to be seen again, for as long as the grace period. */
async function awaitReconnect(key: string, input: GantryTwinInput, twin: GantryTwinState): Promise<GantryWake> {
  const row = Machines.machineWatch(targetOf(input), { take: { presence: PRESENCE_ITEM }, until: RECONNECT }, 'The gantry is offline.');
  const wake = await conditional<WatchWake>(key, {
    ...row,
    subtype: GANTRY_STATE.OFFLINE,
    metadata: { ...row.metadata, serialNumber: input.serialNumber, position: twin.position },
    signalKey: key,
    accumulate: {},
    timeout: WAIT_WATCH,
  });
  const kind = wakeKind(wake);
  if (kind === 'cancelled') return { kind: 'stop' };
  if (kind === 'online') return { kind: 'online' };
  if (kind === 'elapsed') return { kind: 'trouble', code: OFFLINE_CODE };
  return { kind: 'again' };
}

/** One command to the gantry. The reply is null when the move did not complete. */
async function move(key: string, input: GantryTwinInput, op: string, args: Record<string, unknown>, orderId: string | null): Promise<Machines.CommandResolution | null> {
  const row = Machines.commandRow(targetOf(input), op, args);
  const reply = await conditional<Machines.CommandResolution>(key, {
    ...row,
    metadata: { ...row.metadata, ...(orderId ? { orderId } : {}) },
    priority: 2,
    signalKey: key,
    timeout: input.moveTimeout,
  });
  const completed = reply && reply.accepted !== false && reply.status === Machines.COMMAND_STATUS.COMPLETED;
  return completed ? reply : null;
}

/** Take the finished plate off the printer, leave a blank one, and resolve the printer's need as the gantry. */
async function awaitMoves(key: string, input: GantryTwinInput, twin: GantryTwinState): Promise<GantryWake> {
  const stop = twin.stop;
  if (!stop) return { kind: 'moved', ok: false };
  const printer = stop.serialNumber;
  let moved = 0;
  let failed = false;
  let loaded: string | null = null;

  if (stop.kind === STOP_KIND.HARVEST) {
    const unloaded = await move(`${key}-unload`, input, GANTRY_OP.UNLOAD_PLATE, { printer, position: stop.position, plateSerial: stop.plateSerial }, stop.orderId);
    if (unloaded) moved++; else failed = true;
  }
  if (!failed && (stop.reload || stop.kind === STOP_KIND.PLATE)) {
    const reloaded = await move(`${key}-load`, input, GANTRY_OP.LOAD_PLATE, { printer, position: stop.position }, null);
    const plateSerial = (reloaded?.data as { plateSerial?: string } | undefined)?.plateSerial;
    if (reloaded && plateSerial) { moved++; loaded = plateSerial; } else failed = true;
  }

  await resolveNeedAs(input.botExternalId, stop.needId, moved > 0
    ? { outcome: OUTCOME.DONE, plateSerial: loaded, gantry: input.serialNumber }
    : { outcome: OUTCOME.FAILED, code: 'gantry-move-failed', gantry: input.serialNumber });
  return { kind: 'moved', ok: !failed };
}

/** A person clears the gantry. */
async function awaitService(key: string, input: GantryTwinInput, twin: GantryTwinState): Promise<GantryWake> {
  const serviced = await conditional<{ note?: string }>(key, {
    role: ROLE.GANTRY_SERVICING,
    type: ROW_TYPE.SERVICE,
    subtype: GANTRY_STATE.SERVICING,
    description: twin.code ? `The gantry needs service: ${twin.code}.` : 'The gantry needs service.',
    priority: 1,
    metadata: {
      siteId: input.siteId,
      fleetId: input.fleetId,
      machineId: input.machineId,
      serialNumber: input.serialNumber,
      position: twin.position,
      ...(twin.code ? { code: twin.code } : {}),
      machineState: GANTRY_STATE.SERVICING,
    },
    signalKey: key,
    timeout: SERVICE_TIMEOUT,
  });
  if (serviced === null) return { kind: 'stop' };
  return serviced ? { kind: 'serviced' } : { kind: 'again' };
}

const WAITS: Record<GantryState, (key: string, input: GantryTwinInput, twin: GantryTwinState) => Promise<GantryWake>> = {
  [GANTRY_STATE.WAITING]: awaitStop,
  [GANTRY_STATE.WORKING]: awaitMoves,
  [GANTRY_STATE.SERVICING]: awaitService,
  [GANTRY_STATE.OFFLINE]: awaitReconnect,
};

/** The gantry's twin: free, at work on one printer, or waiting for a person. */
export async function gantryTwin(input: GantryTwinInput): Promise<{ machineId: string; stopped: boolean }> {
  const generation = input.generation ?? 0;
  const id = twinWorkflowId(input.machineId, generation);
  let twin: GantryTwinState = { state: input.state ?? GANTRY_STATE.WAITING, position: input.position, stop: input.stop ?? null, code: input.code ?? null };
  for (let n = 1; n <= STATES_PER_RUN; n++) {
    const wake = await WAITS[twin.state](`${id}-${n}-${twin.state}`, input, twin);
    const next = nextGantryState(twin, wake);
    if (!next) return { machineId: input.machineId, stopped: true };
    twin = next;
  }
  const carried: GantryTwinInput = { ...input, ...twin, generation: generation + 1 };
  await DBOS.startWorkflow(gantryTwinWorkflow, { workflowID: twinWorkflowId(input.machineId, generation + 1) })(carried);
  return { machineId: input.machineId, stopped: false };
}

export const gantryTwinWorkflow = registerTwin(gantryTwin, WORKFLOW.GANTRY_TWIN, ['state', 'stop', 'code']);
