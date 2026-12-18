import { Machines } from '@hotmeshio/long-tail';

import type { HandoffRow } from '../../../activities/machines/handoff';
import { GANTRY_EVENT, GANTRY_FAIL, GANTRY_MOVE, GANTRY_RECIPE, GANTRY_STATE, PROCESS, ROLE, STOP_KIND, WORKFLOW, twinWorkflowId, type GantryMove } from '../../../modules/constants';
import type { WatchWake } from '../twin-watch';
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
  /** The blank plate it seated on the printer. */
  placed: string | null;
}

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
 * `process_job_create` once the gantry has said `ready_for_work`, and the
 * gantry's reports end it. A load moves no unit, so the job stands in for one.
 */
export function moveHandoff(key: string, gantry: GantryIdent, stop: GantryStopJob): HandoffRow {
  const move = moveOf(stop);
  const unitId = move === GANTRY_MOVE.LOAD ? key : stop.unitId ?? key;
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
      jobId: key,
      senderJobId: null,
      orderRef: unitId,
      fromMachine: null,
      toMachine: gantry.machineId,
      recipeId: GANTRY_RECIPE,
      recipeVersion: '1',
      process: PROCESS.MOVE,
      parameters: { action: move, targetMachineId: stop.serialNumber, printerPosition: stop.position, plateType: gantry.plateType },
    },
    signal_key: Machines.signalKeys.handoff(key, 0, 1),
    accumulate: {},
  };
}

/** The watch on one action: the plate read at pick, the tray it picked, and how it ended. */
export const MOVE_WATCH = {
  take: {
    started: { key: 'started', keep: ['carrierId'] },
    stage: { key: 'stage:{stage}', keep: ['stage', 'detail'], when: { stage: GANTRY_EVENT.TRAY_PICKED } },
    arrived: { key: 'arrived', keep: ['carrierId', 'detail'] },
    withdrawn: { key: 'withdrawn', keep: ['reason'] },
  },
  until: { any: [{ on: 'arrived' }, { on: 'withdrawn' }, { is: { alarm: 'raised' as const } }] },
};

const itemsOf = (wake: WatchWake) =>
  (wake.$accumulated ?? []).map((item) => ({ ...item, ...(item.payload ?? {}) }) as Record<string, any>);

/**
 * The plate the gantry read at pick. The start can come before the watch
 * opens, when the watch's seed holds it as the machine's last job; the
 * `TRAY_PICKED` stage names the same plate.
 */
function pickedPlate(items: Array<Record<string, any>>, jobId: string): string | null {
  const started = items.find((item) => item.kind === 'started')?.carrierId;
  const seed = items.find((item) => item.kind === 'seed')?.lastJob;
  const seeded = seed?.jobId === jobId && seed?.event === 'started' ? seed.carrierId : undefined;
  const tray = items.find((item) => item.kind === 'stage' && item.stage === GANTRY_EVENT.TRAY_PICKED)?.detail?.carrierId;
  return (started ?? seeded ?? tray ?? null) as string | null;
}

/** The plate the gantry read at pick, from any watch that saw it; null when it picked nothing. */
export const pickedOf = (wake: WatchWake | null | false, jobId: string): string | null =>
  wake ? pickedPlate(itemsOf(wake), jobId) : null;

/**
 * How the action ended. An arrived action (the gantry's `process_end` PASS) seated the blank plate it names; the
 * plate it read at pick is the printed one, whatever the site expected. A
 * withdrawn action carries the gantry's reason.
 */
export function readMove(wake: WatchWake | null | false, move: GantryMove, jobId: string): MoveOutcome {
  if (!wake) return { ok: false, code: GANTRY_FAIL.MOVE_FAILED, picked: null, placed: null };
  const items = itemsOf(wake);
  const arrived = items.find((item) => item.kind === 'arrived');
  const withdrawn = items.find((item) => item.kind === 'withdrawn');
  const picked = pickedPlate(items, jobId);
  // The seated plate from the end, else from the gantry's EMPTY_TRAY_PLACED event
  const tray = items.find((item) => item.kind === 'stage' && item.stage === GANTRY_EVENT.EMPTY_TRAY_PLACED)?.detail?.carrierId;
  const placed = ((arrived?.detail?.placedCarrierId ?? tray) as string | undefined) ?? null;
  if (!arrived) return { ok: false, code: (withdrawn?.reason as string | undefined) || GANTRY_FAIL.MOVE_FAILED, picked, placed: null };
  const seated = Boolean(placed);
  return { ok: seated, code: seated ? null : GANTRY_FAIL.MOVE_FAILED, picked, placed };
}
