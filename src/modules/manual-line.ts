// The manual line's plain values: its line, its steps and the keys its waits run under.

import { LINE_DEFAULT, ROLE } from './constants';

/**
 * The site's two lines. The automated line finishes each unit on machines; the
 * manual line finishes each sales order's frames by hand, as one set in one
 * bag. A sales order, its printers and its people stay on one line.
 */
export const LINE = { AUTOMATED: LINE_DEFAULT, MANUAL: 'line-02' } as const;
export type LineId = typeof LINE[keyof typeof LINE];
export const LINES: readonly LineId[] = Object.values(LINE);

/** The cell the manual line's printers stand in. */
export const MANUAL_CELL = 'manual-print';

/**
 * The line that makes a sales order: the automated line when its number is
 * odd, the manual line when it is even. `S-1001` is automated, `S-1002` manual.
 * An id with no number goes to the automated line.
 */
export function lineOfSalesOrder(salesOrderId: string): LineId {
  const digits = /(\d+)\D*$/.exec(salesOrderId)?.[1];
  return digits && Number(digits.slice(-1)) % 2 === 0 ? LINE.MANUAL : LINE.AUTOMATED;
}

/** The manual line's stations, in the order a set meets them. */
export const MANUAL_STATIONS = [ROLE.GLUING, ROLE.TRIMMING, ROLE.QUALITY_INSPECTING] as const;
export type ManualStation = typeof MANUAL_STATIONS[number];

/** Where a set stands on the manual line. */
export const MANUAL_STEP = {
  PRINTING: ROLE.PRINTING,
  HARVESTING: ROLE.HARVESTING,
  GLUING: ROLE.GLUING,
  TRIMMING: ROLE.TRIMMING,
  QUALITY_INSPECTING: ROLE.QUALITY_INSPECTING,
  REVIEWING: ROLE.MANUAL_REVIEWING,
  /** Passed quality inspection: the bag is done. */
  DONE: 'done',
} as const;
export type ManualStep = typeof MANUAL_STEP[keyof typeof MANUAL_STEP];

/** How a person closes a station's row: the work is done, or the set goes back. */
export const SET_OUTCOME = { DONE: 'done', PROBLEM: 'problem' } as const;

/** The bag label: a template on the bag scheme, sent to the label printer by printing. */
export const BAG_LABEL = { TEMPLATE: 'bag', TRANSPORT: 'zebra' } as const;

/** The manual run a sales order starts for its set. */
export const manualOrderRunId = (salesOrderRunId: string) => `${salesOrderRunId}-manual`;
/** One frame's print run: one per print attempt. */
export const framePrintRunId = (manualRunId: string, unitId: string, attempt: number) => `${manualRunId}-${unitId}-${attempt}`;
/** The row a manual printer holds until the harvester picks its frame: one per print. */
export const handPickKey = (unitId: string, attempt: number) => `hand-pick-${unitId}-${attempt}`;

/** Why a manual printer goes to servicing: the harvester sent it for repair, or never picked its frame. */
export const repairCode = (reason?: string | null) => `sent-for-repair:${reason || 'other'}`;
export const NOT_PICKED_CODE = 'not-picked';

/** The steps a station may send its set back to: printing, or any station before it. */
export function sendBackSteps(station: ManualStation): ManualStep[] {
  return [MANUAL_STEP.PRINTING, ...MANUAL_STATIONS.slice(0, MANUAL_STATIONS.indexOf(station))];
}

/** Whether a move takes a machine from one line to the other: the manual line and the automated line never share a machine. */
export const crossesLines = (from: string | undefined, to: string | undefined) => (from === LINE.MANUAL) !== (to === LINE.MANUAL);
