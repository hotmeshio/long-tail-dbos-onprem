import { DBOS } from '@dbos-inc/dbos-sdk';
import { Machines } from '@hotmeshio/long-tail';
import { conditional } from '@hotmeshio/long-tail-dbos';

import * as needActivities from '../../../activities/escalations/needs';
import * as knowledgeActivities from '../../../activities/knowledge';
import * as handoffActivities from '../../../activities/machines/handoff';
import * as fleetActivities from '../../../activities/machines/fleet';
import { GANTRY_LOOKUPS, lookupId, refsOf, type LookupRef } from '../../../knowledge';
import { proxySteps } from '../../../lib/durable';
import { FLEET, GANTRY_FAIL, GANTRY_STATE, OFFLINE_CODE, OUTCOME, ROLE, ROW_TYPE, WORKFLOW, gantryActionCode, twinWorkflowId, type GantryMove } from '../../../modules/constants';
import { nextGantryState, type GantryState, type GantryStopJob, type GantryTwinState, type GantryWake } from './gantry-states';
import { registerTwin } from '../twin-restart';
import { signBack } from '../sign-back';
import { ALARM, ALARM_ITEM, OFFLINE, PRESENCE_ITEM, RECONNECT, latestAlarm, wakeKind, type WatchWake } from '../twin-watch';
import { GANTRY_FORM, gantryInterceptNote, gantryInterceptOf } from './gantry-form';
import { MOVE_WATCH, moveDescription, moveHandoff, moveOf, pickedOf, readMove, type MoveOutcome } from './gantry-move';

const { resolveNeedAs } = proxySteps(needActivities);
const { openHandoff, withdrawHandoff } = proxySteps(handoffActivities);
const { readMachine } = proxySteps(fleetActivities);
const { pinLookups } = proxySteps(knowledgeActivities);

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
  /** The one plate type this gantry handles. */
  plateType: string;
  generation?: number;
  state?: GantryState;
  stop?: GantryStopJob | null;
  code?: string | null;
  note?: string | null;
}

const targetOf = (input: GantryTwinInput) =>
  Machines.targetOf({ siteId: input.siteId, fleetId: input.fleetId, machineId: input.machineId, role: ROLE.GANTRY });

/** A free gantry offers itself to the printers that need a visit. */
async function awaitStop(key: string, input: GantryTwinInput, twin: GantryTwinState, lookups: LookupRef[]): Promise<GantryWake> {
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
    lookups,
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
      move: (wake.move as GantryMove | undefined) ?? null,
      carrierId: wake.carrierId ?? null,
      unitId: wake.unitId ?? null,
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

/** The action's watch, until it finishes, is withdrawn, or the gantry raises an alarm. Null when it was cancelled. */
async function watchMove(key: string, input: GantryTwinInput, stop: GantryStopJob): Promise<WatchWake | false | null> {
  const row = Machines.machineWatch(targetOf(input), { ...MOVE_WATCH, take: { ...MOVE_WATCH.take, alarm: ALARM_ITEM }, jobId: key }, moveDescription(input.serialNumber, stop));
  return conditional<WatchWake>(`${key}-watch`, {
    ...row,
    subtype: GANTRY_STATE.WORKING,
    metadata: { ...row.metadata, serialNumber: input.serialNumber, printer: stop.serialNumber, position: stop.position, ...(stop.unitId ? { unitId: stop.unitId } : {}) },
    signalKey: `${key}-watch`,
    accumulate: {},
    timeout: input.moveTimeout,
  });
}

/** The printer's need, as the gantry left it: the plate seated, and the plate it took away, even from a failed action. */
function needResolution(input: GantryTwinInput, outcome: MoveOutcome) {
  return outcome.ok
    ? { outcome: OUTCOME.DONE, carrierId: outcome.placed, pickedCarrierId: outcome.picked, gantry: input.serialNumber }
    : { outcome: OUTCOME.FAILED, code: outcome.code, gantry: input.serialNumber, ...(outcome.picked ? { pickedCarrierId: outcome.picked } : {}) };
}

/**
 * One action at the printer, then its need resolves as the gantry. The action
 * is a handoff the gateway sends once the gantry is ready for work; the twin
 * watches the gantry's reports for it. A harvest swaps plates in one visit, a
 * bare bed gets a load, and a printer leaving the pool gets an unload.
 */
async function awaitMoves(key: string, input: GantryTwinInput, twin: GantryTwinState): Promise<GantryWake> {
  const stop = twin.stop;
  if (!stop) return { kind: 'moved', ok: false };
  const move = moveOf(stop);

  // 1. The action, sent when the gantry says it is ready for work
  const handoff = await openHandoff(moveHandoff(key, { ...input, plateType: twin.plateType ?? input.plateType, generation: input.generation ?? 0 }, stop));

  // 2. Its reports, until it ends
  const wake = await watchMove(key, input, stop);
  if (wake === null) return { kind: 'stop' };
  const alarm = wake && wakeKind(wake) === 'alarm' ? latestAlarm(wake).code ?? GANTRY_FAIL.MOVE_FAILED : null;
  const outcome: MoveOutcome = alarm ? { ok: false, code: alarm, picked: pickedOf(wake, key), placed: null } : readMove(wake, move, key);

  // 3. An action that did not finish is withdrawn, whether or not the gantry ended it
  if (!outcome.ok) await withdrawHandoff(handoff.id);

  // 4. The printer's need, resolved as the gantry
  await resolveNeedAs(Machines.controllerName(input.siteId, input.fleetId), stop.needId, needResolution(input, outcome));
  return { kind: 'moved', ok: outcome.ok, code: outcome.code };
}

/** A person clears the gantry and signs it back with its settings as they are now (signBack). */
async function awaitService(key: string, input: GantryTwinInput, twin: GantryTwinState): Promise<GantryWake> {
  const signed = await signBack<{ note?: string }>(key, FLEET.GANTRY, input.machineId, twin.note ? { note: twin.note } : {}, ({ defaults, refusal }) => ({
    role: ROLE.GANTRY_SERVICING,
    type: ROW_TYPE.SERVICE,
    subtype: GANTRY_STATE.SERVICING,
    description: `${input.serialNumber} needs servicing${refusal ? `: ${refusal}` : twin.code ? `: ${twin.code}` : ''}`,
    priority: 1,
    metadata: {
      siteId: input.siteId,
      fleetId: input.fleetId,
      machineId: input.machineId,
      serialNumber: input.serialNumber,
      position: twin.position,
      ...(twin.code ? { code: twin.code } : {}),
      ...(refusal ? { refusal } : {}),
      machineState: GANTRY_STATE.SERVICING,
    },
    envelope: { formDefaults: defaults },
    timeout: SERVICE_TIMEOUT,
  }));
  if (signed === null) return { kind: 'stop' };
  if (!signed) return { kind: 'again' };
  const plateType = signed.change.attributes?.set?.plateType;
  return { kind: 'serviced', ...(plateType ? { plateType: String(plateType) } : {}) };
}

/** A wait for one state. The refs are the lookups the generation pinned, for the row that shows the Step In form. */
type GantryWait = (key: string, input: GantryTwinInput, twin: GantryTwinState, lookups: LookupRef[]) => Promise<GantryWake>;

const WAITS: Record<GantryState, GantryWait> = {
  [GANTRY_STATE.WAITING]: awaitStop,
  [GANTRY_STATE.WORKING]: awaitMoves,
  [GANTRY_STATE.SERVICING]: awaitService,
  [GANTRY_STATE.OFFLINE]: awaitReconnect,
};

/** The gantry's twin: free, at work on one printer, or waiting for a person. */
export async function gantryTwin(input: GantryTwinInput): Promise<{ machineId: string; stopped: boolean }> {
  const generation = input.generation ?? 0;
  const id = twinWorkflowId(input.machineId, generation);
  const stored = await readMachine(FLEET.GANTRY, input.machineId);
  const lookups = refsOf(await pinLookups(GANTRY_LOOKUPS.map(lookupId)), ...GANTRY_LOOKUPS);
  let twin: GantryTwinState = {
    state: input.state ?? GANTRY_STATE.WAITING, position: input.position, stop: input.stop ?? null, code: input.code ?? null, note: input.note ?? null,
    plateType: String(stored?.attributes?.plateType ?? input.plateType),
  };
  for (let n = 1; n <= STATES_PER_RUN; n++) {
    const wake = await WAITS[twin.state](`${id}-${n}-${twin.state}`, input, twin, lookups);
    const next = nextGantryState(twin, wake);
    if (!next) return { machineId: input.machineId, stopped: true };
    twin = next;
  }
  const carried: GantryTwinInput = { ...input, ...twin, generation: generation + 1 };
  await DBOS.startWorkflow(gantryTwinWorkflow, { workflowID: twinWorkflowId(input.machineId, generation + 1) })(carried);
  return { machineId: input.machineId, stopped: false };
}

export const gantryTwinWorkflow = registerTwin(gantryTwin, WORKFLOW.GANTRY_TWIN, ['state', 'stop', 'code', 'note', 'plateType']);
