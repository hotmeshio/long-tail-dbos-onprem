import type { ManualRoute } from '../../knowledge';
import { MANUAL_STATIONS, MANUAL_STEP, SET_OUTCOME, type ManualStation, type ManualStep } from '../../modules/manual-line';
import type { FramePrint } from './frame-print';

/** One frame of the set: its unit, which print it is on, and the printer reserved for that print. */
export interface Frame {
  unitId: string;
  attempt: number;
  serialNumber?: string;
}

/** A frame printed and still on its printer, waiting for the harvester. */
export interface PrintedFrame {
  unitId: string;
  attempt: number;
  serialNumber: string;
}

/** Where a manual set stands. The set travels as one bag; only its failed frames print again. */
export interface SetState {
  step: ManualStep;
  frames: Frame[];
  /** The frames the next printing step prints. */
  toPrint: string[];
  /** The frames on their printers, for the harvester. */
  printed: PrintedFrame[];
  /** Frames that could not be printed, for a person to decide. */
  unprinted: string[];
  /** The bag label is printed: from now on the bag hangs by printing while frames print again. */
  bagged: boolean;
  stoppedAt?: ManualStep;
  reason?: string;
  /** Where a person would send the set, and which frames print again; the reviewer's form starts there. */
  suggested?: ManualStep;
  suggestedFrames?: string[];
}

/** What a frame's print, a harvester, a station or a reviewer resolves a set's wait with. */
export interface SetResolution {
  /** Printing: each frame's print. */
  prints?: FramePrint[];
  /** Harvesting: the frames that failed and why, and the printers sent for repair and why. */
  failed?: string[];
  failReason?: string;
  repair?: string[];
  repairReason?: string;
  /** A station: the work is done, or the set goes back to an earlier step. */
  outcome?: string;
  checks?: Record<string, boolean>;
  /** The add-ons the station checked, one per order and add-on. */
  addonChecks?: Record<string, boolean>;
  reason?: string;
  sendBackTo?: ManualStep;
  /** Frames to print again, when the set goes back to printing. */
  frames?: string[];
  /** Reviewing: the step the set goes to. */
  next?: ManualStep;
  note?: string;
}

/** A set starts at printing, each frame on the printer its sales order reserved. */
export function firstSetState(frames: Array<{ unitId: string; serialNumber: string }>): SetState {
  return {
    step: MANUAL_STEP.PRINTING,
    frames: frames.map(({ unitId, serialNumber }) => ({ unitId, attempt: 1, serialNumber })),
    toPrint: frames.map((frame) => frame.unitId),
    printed: [],
    unprinted: [],
    bagged: false,
  };
}

export const isSetDone = (state: SetState) => state.step === MANUAL_STEP.DONE;
export const isStation = (step: string): step is ManualStation => (MANUAL_STATIONS as readonly string[]).includes(step);

function stop(state: SetState, reason: string, suggested?: ManualStep, suggestedFrames?: string[]): SetState {
  return {
    ...state,
    step: MANUAL_STEP.REVIEWING,
    stoppedAt: state.step,
    reason,
    ...(suggested ? { suggested } : {}),
    ...(suggestedFrames?.length ? { suggestedFrames } : {}),
  };
}

/** Leave review or a stop behind once the set moves on. */
function moveTo(state: SetState, step: ManualStep): SetState {
  const { stoppedAt: _at, reason: _reason, suggested: _suggested, suggestedFrames: _frames, ...rest } = state;
  return { ...rest, step };
}

/** Print some frames again: each is scrap and takes its next attempt on whichever printer is free. The bag waits by printing. */
function reprint(state: SetState, unitIds: string[]): SetState {
  const known = new Set(state.frames.map((frame) => frame.unitId));
  const chosen = [...new Set(unitIds.filter((id) => known.has(id)))];
  const again = chosen.length ? chosen : state.frames.map((frame) => frame.unitId);
  const frames = state.frames.map((frame) => (again.includes(frame.unitId) ? { unitId: frame.unitId, attempt: frame.attempt + 1 } : frame));
  return { ...moveTo(state, MANUAL_STEP.PRINTING), frames, toPrint: again, printed: [], unprinted: [] };
}

/** The frames printed go to the harvester; any that could not print wait for a person after the harvest. */
function afterPrinting(state: SetState, prints: FramePrint[]): SetState {
  const printed = prints.filter((print) => print.printed && print.serialNumber)
    .map(({ unitId, attempt, serialNumber }) => ({ unitId, attempt, serialNumber: serialNumber! }));
  const unprinted = prints.filter((print) => !print.printed).map((print) => print.unitId);
  const attempts = new Map(prints.map((print) => [print.unitId, print.attempt]));
  const frames = state.frames.map((frame) => (attempts.has(frame.unitId) ? { unitId: frame.unitId, attempt: attempts.get(frame.unitId)! } : frame));
  const next = { ...state, frames, toPrint: [], printed, unprinted };
  if (!printed.length) return stop(next, `${unprinted.join(', ')} could not print`, MANUAL_STEP.PRINTING, unprinted);
  return { ...next, step: MANUAL_STEP.HARVESTING };
}

/** The good frames are in the bag. Failed frames print again; the set goes on to the route's first station once every frame is good. */
function afterHarvest(state: SetState, answer: SetResolution, route: ManualRoute): SetState {
  const harvested = { ...state, bagged: true, printed: [] };
  const onPrinters = new Set(state.printed.map((frame) => frame.unitId));
  const failed = (answer.failed ?? []).filter((id) => onPrinters.has(id));
  if (state.unprinted.length) {
    const frames = [...state.unprinted, ...failed];
    return stop(harvested, `${state.unprinted.join(', ')} could not print`, MANUAL_STEP.PRINTING, frames);
  }
  if (failed.length) return reprint(harvested, failed);
  return moveTo(harvested, route.stations[0]);
}

/** A station passes the set to the next one on the route, or sends it back to a step the route allows. */
function afterStation(state: SetState, station: ManualStation, answer: SetResolution, route: ManualRoute): SetState {
  if (answer.outcome === SET_OUTCOME.DONE) {
    const next = route.stations[route.stations.indexOf(station) + 1];
    return moveTo(state, next ?? MANUAL_STEP.DONE);
  }
  if (answer.outcome !== SET_OUTCOME.PROBLEM) return stop(state, `${station} was answered without an outcome`);
  const reason = answer.reason ?? answer.note ?? `${station} reported a problem`;
  const back = answer.sendBackTo;
  if (back && (route.sendBack[station] ?? []).some((step) => step.value === back)) {
    return back === MANUAL_STEP.PRINTING ? reprint(state, answer.frames ?? []) : moveTo(state, back);
  }
  return stop(state, reason, MANUAL_STEP.PRINTING, answer.frames);
}

/** A set leaves review only for a step on the route a person chose. A review that ends with no choice is posted again. */
function afterReview(state: SetState, answer: SetResolution | null | false, route: ManualRoute): SetState {
  const next = answer ? answer.next : undefined;
  if (!next) return state;
  if (next === MANUAL_STEP.PRINTING) return reprint(state, (answer && answer.frames) || state.suggestedFrames || []);
  return isStation(next) && route.stations.includes(next) ? moveTo(state, next) : state;
}

/**
 * The set's next state, from how its current wait ended: a resolution, a
 * cancellation (null) or an expiry (false). Printed frames go to the
 * harvester, then the set meets the stations of the route it pinned in order,
 * and is done when the last one passes it.
 */
export function nextSetState(state: SetState, resolution: SetResolution | null | false, route: ManualRoute): SetState {
  if (state.step === MANUAL_STEP.REVIEWING) return afterReview(state, resolution, route);
  if (!resolution) {
    const ended = resolution === null ? 'was cancelled' : 'expired';
    const onPrinters = state.printed.map((frame) => frame.unitId);
    return stop(state, `the ${state.step} wait ${ended}`, MANUAL_STEP.PRINTING, onPrinters);
  }
  if (state.step === MANUAL_STEP.PRINTING) return afterPrinting(state, resolution.prints ?? []);
  if (state.step === MANUAL_STEP.HARVESTING) return afterHarvest(state, resolution, route);
  if (isStation(state.step)) return afterStation(state, state.step, resolution, route);
  return state;
}
