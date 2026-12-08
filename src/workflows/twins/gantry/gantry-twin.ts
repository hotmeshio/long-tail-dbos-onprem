import { DBOS } from '@dbos-inc/dbos-sdk';
import { Machines } from '@hotmeshio/long-tail';
import { conditional } from '@hotmeshio/long-tail-dbos';

import * as needActivities from '../../../activities/escalations/needs';
import { proxySteps } from '../../../lib/durable';
import { GANTRY_FAIL, GANTRY_OP, GANTRY_STATE, OFFLINE_CODE, OUTCOME, ROLE, ROW_TYPE, STOP_KIND, WORKFLOW, gantryActionCode, twinWorkflowId } from '../../../modules/constants';
import { nextGantryState, type GantryState, type GantryStopJob, type GantryTwinState, type GantryWake } from './gantry-states';
import { registerTwin } from '../twin-restart';
import { ALARM, ALARM_ITEM, OFFLINE, PRESENCE_ITEM, RECONNECT, wakeKind, type WatchWake } from '../twin-watch';
import { GANTRY_FORM, gantryInterceptNote, gantryInterceptOf } from './gantry-form';

const { resolveNeedAs } = proxySteps(needActivities);

const STATES_PER_RUN = Number(process.env.TWIN_STATES_PER_RUN ?? 50);
const WAIT_WATCH = '2d';
const SERVICE_TIMEOUT = '7d';

export interface GantryTwinInput {
  siteId: string;
  fleetId: string;
  machineId: string;
  serialNumber: string;
  position: number;
  moveTimeout: string;
  generation?: number;
  state?: GantryState;
  stop?: GantryStopJob | null;
  code?: string | null;
  note?: string | null;
}

const targetOf = (input: GantryTwinInput) =>
  Machines.targetOf({ siteId: input.siteId, fleetId: input.fleetId, machineId: input.machineId, role: ROLE.GANTRY });

/** A free gantry offers itself to the printers that need a visit. */
async function awaitStop(key: string, input: GantryTwinInput, twin: GantryTwinState): Promise<GantryWake> {
  const row = Machines.machineWatch(targetOf(input), { take: { alarm: ALARM_ITEM }, until: { any: [ALARM, OFFLINE] } }, `${input.serialNumber} is waiting`);
  const wake = await conditional<WatchWake & Partial<GantryStopJob>>(key, {
    ...row,
    subtype: GANTRY_STATE.WAITING,
    metadata: {
      ...row.metadata,
      serialNumber: input.serialNumber,
      signalKey: key,
      position: twin.position,
    },
    formSchema: GANTRY_FORM,
    signalKey: key,
    accumulate: {},
    timeout: WAIT_WATCH,
  });
  const kind = wakeKind(wake);
  if (kind === 'cancelled') return { kind: 'stop' };
  if (kind === 'timeout' || !wake) return { kind: 'again' };
  const answer = gantryInterceptOf(wake);
  if (answer) return { kind: 'trouble', code: gantryActionCode(answer.reason), note: gantryInterceptNote(answer) };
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
      carrierId: wake.carrierId ?? null,
      orderId: wake.orderId ?? null,
    },
  };
}

/** A gantry that went offline waits to be seen again, for as long as the grace period. */
async function awaitReconnect(key: string, input: GantryTwinInput, twin: GantryTwinState): Promise<GantryWake> {
  const row = Machines.machineWatch(targetOf(input), { take: { presence: PRESENCE_ITEM }, until: RECONNECT }, `${input.serialNumber} is offline`);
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

/** One command to the gantry, and its last reply. Null when none came in time. */
async function move(key: string, input: GantryTwinInput, op: string, args: Record<string, unknown>, orderId: string | null, description: string): Promise<Machines.CommandResolution | null> {
  const row = Machines.commandRow(targetOf(input), op, args);
  const reply = await conditional<Machines.CommandResolution>(key, {
    ...row,
    description,
    metadata: { ...row.metadata, ...(orderId ? { orderId } : {}) },
    priority: 2,
    signalKey: key,
    timeout: input.moveTimeout,
  });
  return reply || null;
}

/**
 * One visit to the printer, then its need resolves as the gantry. A harvest is
 * one swap: the finished plate comes off and, when the stop asks for a reload,
 * a blank one goes on. A bare bed gets a load alone.
 */
async function awaitMoves(key: string, input: GantryTwinInput, twin: GantryTwinState): Promise<GantryWake> {
  const stop = twin.stop;
  if (!stop) return { kind: 'moved', ok: false };
  const at = { printer: stop.serialNumber, position: stop.position };
  const harvest = stop.kind === STOP_KIND.HARVEST;
  const reply = harvest
    ? await move(`${key}-swap`, input, GANTRY_OP.SWAP_PLATE, { ...at, carrierId: stop.carrierId, reload: stop.reload }, stop.orderId,
      `${input.serialNumber} swaps the plate on ${stop.serialNumber}${stop.orderId ? ` for ${stop.orderId}` : ''}`)
    : await move(`${key}-load`, input, GANTRY_OP.LOAD_PLATE, at, null, `${input.serialNumber} loads a plate on ${stop.serialNumber}`);

  const completed = Boolean(reply) && reply?.accepted !== false && reply?.status === Machines.COMMAND_STATUS.COMPLETED;
  const loaded = (reply?.data as { carrierId?: string } | undefined)?.carrierId ?? null;
  const ok = completed && (Boolean(loaded) || (harvest && !stop.reload));
  const code = ok ? null : reply?.code ?? GANTRY_FAIL.MOVE_FAILED;

  await resolveNeedAs(Machines.controllerName(input.siteId, input.fleetId), stop.needId, completed
    ? { outcome: OUTCOME.DONE, carrierId: loaded, gantry: input.serialNumber }
    : { outcome: OUTCOME.FAILED, code, gantry: input.serialNumber });
  return { kind: 'moved', ok, code };
}

/** A person clears the gantry. */
async function awaitService(key: string, input: GantryTwinInput, twin: GantryTwinState): Promise<GantryWake> {
  const serviced = await conditional<{ note?: string }>(key, {
    role: ROLE.GANTRY_SERVICING,
    type: ROW_TYPE.SERVICE,
    subtype: GANTRY_STATE.SERVICING,
    description: twin.code ? `${input.serialNumber} needs servicing: ${twin.code}` : `${input.serialNumber} needs servicing`,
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
    ...(twin.note ? { envelope: { formDefaults: { note: twin.note } } } : {}),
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
  let twin: GantryTwinState = {
    state: input.state ?? GANTRY_STATE.WAITING, position: input.position, stop: input.stop ?? null, code: input.code ?? null, note: input.note ?? null,
  };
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

export const gantryTwinWorkflow = registerTwin(gantryTwin, WORKFLOW.GANTRY_TWIN, ['state', 'stop', 'code', 'note']);
