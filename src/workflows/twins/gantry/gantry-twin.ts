import { DBOS } from '@dbos-inc/dbos-sdk';
import { Machines } from '@hotmeshio/long-tail';
import { conditional } from '@hotmeshio/long-tail-dbos';

import * as needActivities from '../../../activities/escalations/needs';
import * as gantryActivities from '../../../activities/gantry';
import { actionStanding, type GantryStateView } from '../../../activities/gantry/reconcile';
import * as knowledgeActivities from '../../../activities/knowledge';
import * as handoffActivities from '../../../activities/machines/handoff';
import * as fleetActivities from '../../../activities/machines/fleet';
import { GANTRY_LOOKUPS, lookupId, refsOf, type LookupRef } from '../../../knowledge';
import { proxySteps } from '../../../lib/durable';
import { ALARM_LEVEL, FLEET, GANTRY_FAIL, GANTRY_MOVE, GANTRY_NEST_HOLD_MINUTES, GANTRY_STATE, OFFLINE_CODE, OUTCOME, ROLE, ROW_TYPE, WORKFLOW, gantryActionCode, twinWorkflowId, type GantryMove } from '../../../modules/constants';
import { nextGantryState, type GantryState, type GantryStopJob, type GantryTwinState, type GantryWake } from './gantry-states';
import { registerTwin } from '../twin-restart';
import { signBack } from '../sign-back';
import { ALARM_ITEM, CRITICAL_ALARM, OFFLINE, PRESENCE_ITEM, RECONNECT, latestAlarm, wakeKind, type WatchWake } from '../twin-watch';
import { GANTRY_FORM, gantryInterceptNote, gantryInterceptOf } from './gantry-form';
import { alarmReason } from '../../../fleets/gantry/catalog';
import { MESSAGE } from '../../../fleets/spec/protocol';
import { gantryActionId, moveDescription, moveHandoff, moveOf, moveWatch, pickedOf, readMove, readStanding, type MoveOutcome } from './gantry-move';

const { holdNeedAs, resolveNeedAs } = proxySteps(needActivities);
const { openHandoff, withdrawHandoff } = proxySteps(handoffActivities);
const { readMachine } = proxySteps(fleetActivities);
const { pinLookups } = proxySteps(knowledgeActivities);
const { settleNest } = proxySteps(gantryActivities);

const STATES_PER_RUN = Number(process.env.TWIN_STATES_PER_RUN ?? 50);
const WAIT_WATCH = '2d';
const SERVICE_TIMEOUT = '7d';
const COMMAND_TIMEOUT = '2m';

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
  /**
   * Ask the gantry what it holds before the first wait. Set on every run this
   * code starts; a run replayed from before it lacks it, so its steps replay
   * in the order they were recorded.
   */
  sync?: boolean;
  state?: GantryState;
  stop?: GantryStopJob | null;
  code?: string | null;
  note?: string | null;
}

const targetOf = (input: GantryTwinInput) =>
  Machines.targetOf({ siteId: input.siteId, fleetId: input.fleetId, machineId: input.machineId, role: ROLE.GANTRY });

/** A free gantry offers itself to the printers that need a visit. */
async function awaitStop(key: string, input: GantryTwinInput, twin: GantryTwinState, lookups: LookupRef[]): Promise<GantryWake> {
  const row = Machines.machineWatch(targetOf(input), { take: { alarm: ALARM_ITEM }, until: { any: [CRITICAL_ALARM, OFFLINE] } }, `${input.serialNumber} is waiting`);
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
  if (kind === 'alarm' && wake) return { kind: 'trouble', code: alarmReason(latestAlarm(wake).code) };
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
      line: wake.line ?? null,
      printJobId: wake.printJobId ?? null,
    },
  };
}

/** The gantry's own word on what it holds, as the answer to a command row; null when it gave none. */
async function askState(key: string, input: GantryTwinInput): Promise<GantryStateView | null> {
  const answer = await conditional<{ accepted?: boolean; data?: GantryStateView }>(key, {
    ...Machines.commandRow(targetOf(input), MESSAGE.REQUEST_GANTRY_STATE, {}),
    description: `${input.serialNumber}: what does it hold?`,
    signalKey: key,
    timeout: COMMAND_TIMEOUT,
  });
  return answer && answer.accepted && answer.data ? answer.data : null;
}

/**
 * Ask the gantry what it holds and reconcile the site's record of its nest
 * with it, telling a gantry that forgot its nest what is in it. Done when the
 * twin starts and when the gantry comes back, so a restart on either side
 * resumes from what is really there.
 */
async function syncGantry(key: string, input: GantryTwinInput): Promise<GantryStateView | null> {
  const state = await askState(key, input);
  if (state) await settleNest({ siteId: input.siteId, fleetId: input.fleetId, machineId: input.machineId }, state);
  return state;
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
  if (kind === 'online') {
    await syncGantry(`${key}-sync`, input);
    return { kind: 'online' };
  }
  if (kind === 'elapsed') return { kind: 'trouble', code: OFFLINE_CODE };
  return { kind: 'again' };
}

/** The action's watch, until it finishes, is withdrawn, or an alarm names it or stops the gantry. Null when it was cancelled. */
async function watchMove(key: string, watchKey: string, input: GantryTwinInput, stop: GantryStopJob): Promise<WatchWake | false | null> {
  const watch = moveWatch(moveOf(stop), gantryActionId(key));
  const row = Machines.machineWatch(targetOf(input), { ...watch, take: { ...watch.take, alarm: ALARM_ITEM }, jobId: gantryActionId(key) }, moveDescription(input.serialNumber, stop));
  return conditional<WatchWake>(watchKey, {
    ...row,
    subtype: GANTRY_STATE.WORKING,
    metadata: { ...row.metadata, serialNumber: input.serialNumber, printer: stop.serialNumber, position: stop.position, ...(stop.unitId ? { unitId: stop.unitId } : {}) },
    signalKey: watchKey,
    accumulate: {},
    timeout: input.moveTimeout,
  });
}

/** What the harvest need carries while its plate waits in the nest: the plates the gantry read, for the exit that resolves it. */
const nestFacets = (input: GantryTwinInput, outcome: MoveOutcome, actionId: string) => ({
  inNest: true, actionId, pickedCarrierId: outcome.picked, placedCarrierId: outcome.placed, gantry: input.serialNumber,
});

/** How an action ended, and the level of the alarm that ended it, if one did. */
interface MoveEnd { outcome: MoveOutcome; alarmLevel: string | null }

/**
 * How the action ended. A watch that heard nothing in time asks the gantry:
 * its plate in the nest means it is done, an action still queued is watched
 * once more, and one the gantry never took is lost. Null when it was cancelled.
 */
async function endOf(key: string, input: GantryTwinInput, stop: GantryStopJob): Promise<MoveEnd | null> {
  const actionId = gantryActionId(key);
  for (const watchKey of [`${key}-watch`, `${key}-rewatch`]) {
    const wake = await watchMove(key, watchKey, input, stop);
    if (wake === null) return null;
    if (wake) {
      const raised = wakeKind(wake) === 'alarm' ? latestAlarm(wake) : null;
      if (!raised) return { outcome: readMove(wake, moveOf(stop), actionId), alarmLevel: null };
      return { outcome: { ok: false, code: alarmReason(raised.code), picked: pickedOf(wake, actionId), placed: null }, alarmLevel: raised.level ?? null };
    }
    const state = await syncGantry(`${watchKey}-sync`, input);
    const settled = state ? readStanding(actionStanding(state, actionId)) : null;
    if (settled) return { outcome: settled, alarmLevel: null };
  }
  return { outcome: readMove(false, moveOf(stop), actionId), alarmLevel: null };
}

/**
 * The printer's need, as the gantry left it: the plate seated, and the plate it
 * took away, even from a failed action. A warning that failed the action marks
 * the printer as needing a person.
 */
function needResolution(input: GantryTwinInput, outcome: MoveOutcome, atPrinter: boolean) {
  return outcome.ok
    ? { outcome: OUTCOME.DONE, carrierId: outcome.placed, pickedCarrierId: outcome.picked, gantry: input.serialNumber }
    : { outcome: OUTCOME.FAILED, code: outcome.code, gantry: input.serialNumber, ...(outcome.picked ? { pickedCarrierId: outcome.picked } : {}), ...(atPrinter ? { atPrinter } : {}) };
}

/**
 * One action at the printer, then its need, as the gantry. The action is a
 * handoff the gateway sends as `schedule_gantry`; the twin watches the
 * gantry's reports for it, one action at a time. A harvest unloads the printed
 * plate into the nest and seats a blank one in one visit, and a bare bed gets
 * a load. The gantry is free once the action closes, but a harvest is not done
 * until its plate leaves the nest: the gantry holds the printer's need, with
 * the plates it read, and the plate's `product_exit` resolves it.
 */
async function awaitMoves(key: string, input: GantryTwinInput, twin: GantryTwinState): Promise<GantryWake> {
  const stop = twin.stop;
  if (!stop) return { kind: 'moved', ok: false };

  // 1. The action
  const handoff = await openHandoff(moveHandoff(key, { ...input, plateType: twin.plateType ?? input.plateType, generation: input.generation ?? 0 }, stop));

  // 2. Its reports, until it ends, or the gantry's word on it
  const ended = await endOf(key, input, stop);
  if (ended === null) return { kind: 'stop' };
  const { outcome } = ended;
  const carryOn = ended.alarmLevel !== null && ended.alarmLevel !== ALARM_LEVEL.FATAL;

  // 3. An action that did not finish is withdrawn, whether or not the gantry ended it
  if (!outcome.ok) await withdrawHandoff(handoff.id);

  // 4. A plate in the nest keeps its harvest open until it leaves; any other end resolves the printer's need now
  const account = Machines.controllerName(input.siteId, input.fleetId);
  const nested = outcome.ok && moveOf(stop) === GANTRY_MOVE.UNLOAD && outcome.picked
    ? await holdNeedAs(account, stop.needId, GANTRY_NEST_HOLD_MINUTES, nestFacets(input, outcome, gantryActionId(key)))
    : false;
  if (!nested) await resolveNeedAs(account, stop.needId, needResolution(input, outcome, carryOn));
  // 5. A critical alarm stopped the gantry; a lesser one failed only this action, and the gantry carries on
  return { kind: 'moved', ok: outcome.ok, code: outcome.code, ...(carryOn ? { carryOn } : {}) };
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
  // A free gantry starts from what it really holds, so a restart on either side resumes from the nest as it is
  if (input.sync && twin.state === GANTRY_STATE.WAITING && !twin.stop) await syncGantry(`${id}-0-sync`, input);
  for (let n = 1; n <= STATES_PER_RUN; n++) {
    const wake = await WAITS[twin.state](`${id}-${n}-${twin.state}`, input, twin, lookups);
    const next = nextGantryState(twin, wake);
    if (!next) return { machineId: input.machineId, stopped: true };
    twin = next;
  }
  const carried: GantryTwinInput = { ...input, ...twin, generation: generation + 1, sync: true };
  await DBOS.startWorkflow(gantryTwinWorkflow, { workflowID: twinWorkflowId(input.machineId, generation + 1) })(carried);
  return { machineId: input.machineId, stopped: false };
}

export const gantryTwinWorkflow = registerTwin(gantryTwin, WORKFLOW.GANTRY_TWIN, ['state', 'stop', 'code', 'note', 'plateType']);
