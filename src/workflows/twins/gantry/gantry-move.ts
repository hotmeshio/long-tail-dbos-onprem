import { Machines } from '@hotmeshio/long-tail';

import type { HandoffRow } from '../../../activities/machines/handoff';
import { subtaskName } from '../../../fleets/printer/bambu/protocol';
import { stableMessageId } from '../../../fleets/spec/envelope';
import { printerLocation, printerUuid } from '../../../floor/printer-identity';
import { GANTRY_FAIL, GANTRY_MOVE, GANTRY_RECIPE, GANTRY_STAGE, GANTRY_STATE, PROCESS, ROLE, STOP_KIND, WORKFLOW, twinWorkflowId, type GantryMove } from '../../../modules/constants';
import { CRITICAL_ALARM, actionAlarm, type WatchWake } from '../twin-watch';
import type { GantryStopJob } from './gantry-states';

/** Who the gantry is, as its action and its watch name it. */
export interface GantryIdent {
  siteId: string;
  fleetId: string;
  machineId: string;
  serialNumber: string;
  plateType: string;
  generation?: number;
}

/** How one action ended, read from the watch that followed it. */
export interface MoveOutcome {
  ok: boolean;
  code: string | null;
  /** The plate the gantry read at pick: the printed plate now on the outfeed. */
  picked: string | null;
  /** The blank plate it seated on the printer; null when it left the bed bare. */
  placed: string | null;
}

/** An action's id on the wire (`action_id`): a UUID from the twin's key, the same after a restart. */
export const gantryActionId = (key: string): string => stableMessageId(key, 'action');

/** A harvest unloads the printed plate and seats a blank one; a bare bed gets a load. */
export function moveOf(stop: Pick<GantryStopJob, 'kind'>): GantryMove {
  return stop.kind === STOP_KIND.PLATE ? GANTRY_MOVE.LOAD : GANTRY_MOVE.UNLOAD;
}

/** The action as a sentence: `gantry-01 unloads the plate from PRN-001 for A-3001-1`. */
export function moveDescription(serial: string, stop: GantryStopJob): string {
  const move = moveOf(stop);
  if (move === GANTRY_MOVE.LOAD) return `${serial} loads a plate on ${stop.serialNumber}`;
  return `${serial} unloads the plate from ${stop.serialNumber}${stop.unitId ? ` for ${stop.unitId}` : ''}`;
}

/**
 * The action as a handoff to the gantry: the gateway sends it as
 * `schedule_gantry`, and the gantry's reports, each naming the action, end it.
 * Its job id is the action's id, and the action is its one unit, so the
 * unload, or a load's placement scan, closes it. An unload names the finished
 * print and the unit it carries.
 */
export function moveHandoff(key: string, gantry: GantryIdent, stop: GantryStopJob): HandoffRow {
  const move = moveOf(stop);
  const actionId = gantryActionId(key);
  const unitId = actionId;
  const printJobId = move === GANTRY_MOVE.UNLOAD && stop.printJobId && stop.unitId ? subtaskName(stop.printJobId, stop.unitId) : null;
  return {
    role: ROLE.GANTRY,
    type: Machines.ROW_TYPE.HANDOFF,
    subtype: GANTRY_STATE.WORKING,
    description: moveDescription(gantry.serialNumber, stop),
    priority: 2,
    // The twin's run, so the row reads as part of it and a restart withdraws it; no task queue, so nothing reruns.
    workflow_id: twinWorkflowId(gantry.machineId, gantry.generation ?? 0),
    workflow_type: WORKFLOW.GANTRY_TWIN,
    metadata: {
      siteId: gantry.siteId,
      fleetId: gantry.fleetId,
      machineId: gantry.machineId,
      serialNumber: gantry.serialNumber,
      printer: stop.serialNumber,
      position: stop.position,
      ...(stop.unitId ? { unitId: stop.unitId } : {}),
      units: [{ unitId, carrierId: move === GANTRY_MOVE.LOAD ? null : stop.carrierId }],
      jobId: actionId,
      senderJobId: null,
      orderRef: unitId,
      fromMachine: null,
      toMachine: gantry.machineId,
      recipeId: GANTRY_RECIPE,
      recipeVersion: '1',
      process: PROCESS.MOVE,
      parameters: {
        action: move, targetMachineId: stop.serialNumber, printerId: printerUuid(stop.serialNumber),
        printerLocation: printerLocation(stop.line, stop.position), plateType: gantry.plateType, printJobId,
      },
    },
    signal_key: Machines.signalKeys.handoff(key, 0, 1),
    accumulate: {},
  };
}

const MOVE_TAKE = {
  started: { key: 'started', keep: ['carrierId'] },
  stage: { key: 'stage:{stage}', keep: ['stage', 'carrierId', 'detail'], when: { stage: GANTRY_STAGE.PLACED } },
  arrived: { key: 'arrived', keep: ['carrierId', 'detail'] },
  withdrawn: { key: 'withdrawn', keep: ['reason'] },
};
/**
 * The watch on one action: the plate taken off, the plate seated, and how it
 * ended. An unload ends at the gantry's `product_unload`; a load at its
 * placement scan. A withdrawal, an alarm naming the action, or a critical
 * alarm ends it early; any other alarm is only recorded.
 */
export const moveWatch = (move: GantryMove, actionId: string) => ({
  take: MOVE_TAKE,
  until: { any: [{ on: move === GANTRY_MOVE.LOAD ? 'stage' : 'arrived' }, { on: 'withdrawn' }, CRITICAL_ALARM, actionAlarm(actionId)] },
});

const itemsOf = (wake: WatchWake) =>
  (wake.$accumulated ?? []).map((item) => ({ ...item, ...(item.payload ?? {}) }) as Record<string, any>);

/**
 * The plate the gantry took off: from its unload, or the alarm that stopped
 * it holding one. The report can come before the watch opens, when the
 * watch's seed holds it as the machine's last job.
 */
function pickedPlate(items: Array<Record<string, any>>, jobId: string): string | null {
  const started = items.find((item) => item.kind === 'started')?.carrierId;
  const seed = items.find((item) => item.kind === 'seed')?.lastJob;
  const seeded = seed?.jobId === jobId && seed?.event === 'started' ? seed.carrierId : undefined;
  return (started ?? seeded ?? null) as string | null;
}

/** The plate the gantry read at pick, from any watch that saw it; null when it picked nothing. */
export const pickedOf = (wake: WatchWake | null | false, jobId: string): string | null =>
  wake ? pickedPlate(itemsOf(wake), jobId) : null;

/**
 * How the action ended. An unload's `product_unload` names the plate taken
 * off, which is the printed one whatever the site expected, and the blank it
 * seated, which the placement scan confirms. An unload that left the bed bare
 * is done too: the printer then asks for a load. A load ends at its placement
 * scan. A withdrawn action carries the gantry's reason.
 */
export function readMove(wake: WatchWake | null | false, move: GantryMove, jobId: string): MoveOutcome {
  if (!wake) return { ok: false, code: GANTRY_FAIL.MOVE_FAILED, picked: null, placed: null };
  const items = itemsOf(wake);
  const arrived = items.find((item) => item.kind === 'arrived');
  const withdrawn = items.find((item) => item.kind === 'withdrawn');
  const scanned = (items.find((item) => item.kind === 'stage' && item.stage === GANTRY_STAGE.PLACED)?.carrierId ?? null) as string | null;
  const picked = pickedPlate(items, jobId);
  if (move === GANTRY_MOVE.LOAD) {
    return scanned ? { ok: true, code: null, picked: null, placed: scanned } : { ok: false, code: (withdrawn?.reason as string | undefined) || GANTRY_FAIL.MOVE_FAILED, picked: null, placed: null };
  }
  if (!arrived) return { ok: false, code: (withdrawn?.reason as string | undefined) || GANTRY_FAIL.MOVE_FAILED, picked, placed: null };
  const placed = ((arrived.detail?.placedCarrierId ?? scanned) as string | null) ?? null;
  const bare = arrived.detail?.swap === false;
  const ok = bare || Boolean(placed);
  return { ok, code: ok ? null : GANTRY_FAIL.MOVE_FAILED, picked, placed: bare ? null : placed };
}
