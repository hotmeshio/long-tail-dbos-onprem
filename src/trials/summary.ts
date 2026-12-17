import { ESCALATION_STATUS, OUTCOME, ROLE } from '../modules/constants';
import { FRAME_VERDICT, HARVEST_PHASE, SET_OUTCOME } from '../modules/manual-line';
import type { TrialProgram } from './program';

/** A row of the trial's sales order, as the summary reads it. */
export interface TrialRow {
  role: string;
  subtype?: string;
  status: string;
  description?: string;
  created_at?: string;
  metadata?: Record<string, unknown> | null;
  resolver_payload?: string | Record<string, unknown> | null;
}

/** One unit's way through the floor. */
export interface UnitPath {
  unitId: string;
  /** Each step in order: `printing`, `review printing (print-failed) → printing`, `packaging rejected (fit)`. */
  path: string[];
  prints: number;
  stops: number;
  rejects: number;
  bagged: boolean;
}

export const VERDICT = { SHIPPED: 'shipped', STUCK: 'stuck' } as const;
export type Verdict = typeof VERDICT[keyof typeof VERDICT];

export interface TrialReport {
  trialId: string;
  flavor: string;
  seed: number;
  verdict: Verdict;
  minutes: number;
  totals: { units: number; bagged: number; prints: number; stops: number; rejects: number };
  units: UnitPath[];
  /** A manual line set's way through the floor, as one bag: `harvest (3 frames)`, `quality-inspecting sent back to trimming (rough-finish)`. */
  set?: string[];
  /** Rows still open when the trial ended: empty when it shipped. */
  open: string[];
  notes?: string;
}

const UNIT_ROLES: readonly string[] = [
  ROLE.PRIORITIZING, ROLE.PRINTING, ROLE.HARVESTING, ROLE.PRINT_SERVICING, ROLE.MOUNTING, ROLE.EDGING, ROLE.INSPECTING, ROLE.AUTOMATED_REVIEWING, ROLE.PACKAGING,
];

function payloadOf(row: TrialRow): Record<string, unknown> {
  const raw = row.resolver_payload;
  if (!raw) return {};
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

const unitOf = (row: TrialRow, units: Set<string>): string | null => {
  const md = row.metadata ?? {};
  const id = typeof md.unitId === 'string' ? md.unitId : typeof md.ownerId === 'string' ? md.ownerId : null;
  return id && units.has(id) ? id : null;
};

/** A harvest that went through is part of printing; only a failed one is a step of its own. */
const isRoutine = (row: TrialRow) => row.role === ROLE.HARVESTING && payloadOf(row).outcome === OUTCOME.DONE;

/** The manual line's set queues: one row per set, found by its sales order. A harvest is a step once, by its start. */
const SET_ROLES: readonly string[] = [ROLE.BATCH_HARVESTING, ROLE.GLUING, ROLE.TRIMMING, ROLE.QUALITY_INSPECTING, ROLE.MANUAL_REVIEWING];
const isSetRow = (row: TrialRow, salesOrderId: string) =>
  SET_ROLES.includes(row.role) && row.metadata?.salesOrderId === salesOrderId
  && (row.role !== ROLE.BATCH_HARVESTING || Number(row.metadata?.phase) === HARVEST_PHASE.START);

const at = (row: TrialRow) => Date.parse(row.created_at ?? '');

/** A frame turned down at its harvest: answered bad, or its row cancelled or expired before it reached the bag. */
function turnedDown(row: TrialRow): string | null {
  if (row.status === ESCALATION_STATUS.PENDING) return null;
  const answer = payloadOf(row);
  if (row.status === ESCALATION_STATUS.RESOLVED && answer.frame !== FRAME_VERDICT.BAD) return null;
  return typeof answer.failReason === 'string' && answer.failReason ? answer.failReason : row.status;
}

/** A harvest as a step: its frames, and those turned down with why. Each frame's row is its last one opened before the harvest started. */
function harvestStepOf(start: TrialRow, frameRows: TrialRow[]): string {
  const frames = Array.isArray(start.metadata?.frames) ? start.metadata!.frames as string[] : [];
  const step = `harvest (${frames.length} ${frames.length === 1 ? 'frame' : 'frames'})`;
  const down = frames.flatMap((unitId) => {
    const row = frameRows.filter((frame) => frame.metadata?.unitId === unitId && at(frame) <= at(start)).pop();
    const why = row ? turnedDown(row) : null;
    return why ? [`${unitId} failed (${why})`] : [];
  });
  return down.length ? `${step}: ${down.join(', ')}` : step;
}

/** One set row as a step of the set's path. */
function setStepOf(row: TrialRow, frameRows: TrialRow[]): string {
  const md = row.metadata ?? {};
  const answer = payloadOf(row);
  if (row.role === ROLE.BATCH_HARVESTING) return harvestStepOf(row, frameRows);
  if (row.role === ROLE.MANUAL_REVIEWING) {
    const next = typeof answer.next === 'string' ? ` → ${answer.next}` : '';
    return `review ${String(md.stoppedAt ?? row.subtype ?? '')} (${String(md.reason ?? 'stopped')})${next}`;
  }
  if (answer.outcome === SET_OUTCOME.PROBLEM) return `${row.role} sent back to ${String(answer.sendBackTo ?? 'review')} (${String(answer.reason ?? '')})`;
  return row.role;
}

/** Quality inspecting passed the set: every frame is in the bag. */
const setPassed = (rows: TrialRow[]) =>
  rows.some((row) => row.role === ROLE.QUALITY_INSPECTING && row.status === ESCALATION_STATUS.RESOLVED && payloadOf(row).outcome === SET_OUTCOME.DONE);

/** One row as a step of the unit's path. */
function stepOf(row: TrialRow): string {
  const md = row.metadata ?? {};
  const answer = payloadOf(row);
  if (row.role === ROLE.AUTOMATED_REVIEWING) {
    const next = typeof answer.next === 'string' ? ` → ${answer.next}` : '';
    return `review ${String(md.stoppedAt ?? row.subtype ?? '')} (${String(md.reason ?? 'stopped')})${next}`;
  }
  if (row.role === ROLE.HARVESTING) return `harvest failed (${String(answer.code ?? 'failed')})`;
  if (row.role === ROLE.PRINT_SERVICING) return `print servicing (${String(md.code ?? 'servicing')})${typeof answer.print === 'string' ? ` → ${answer.print}` : ''}`;
  if (row.role === ROLE.PACKAGING && answer.outcome === OUTCOME.REJECTED) return `packaging rejected (${String(answer.reason ?? '')})`;
  if (row.role === ROLE.PACKAGING && row.status === ESCALATION_STATUS.RESOLVED) return 'packed';
  return row.role;
}

/** Each unit's path, the totals, and what was left open, from the rows of the trial's sales order. */
export function summarize(program: TrialProgram, rows: TrialRow[], shipped: boolean, minutes: number, notes?: string): TrialReport {
  const units = new Set(program.units);
  const sorted = [...rows].sort((a, b) => Date.parse(a.created_at ?? '') - Date.parse(b.created_at ?? ''));
  const setRows = sorted.filter((row) => isSetRow(row, program.salesOrderId));
  const frameRows = sorted.filter((row) => row.role === ROLE.PRINT_HARVESTING && row.metadata?.salesOrderId === program.salesOrderId);
  const setDone = setPassed(setRows);
  const paths: UnitPath[] = program.units.map((unitId) => {
    const own = sorted.filter((row) => UNIT_ROLES.includes(row.role) && unitOf(row, units) === unitId && !isRoutine(row));
    return {
      unitId,
      path: own.map(stepOf),
      prints: own.filter((row) => row.role === ROLE.PRINTING).length,
      stops: own.filter((row) => row.role === ROLE.AUTOMATED_REVIEWING).length,
      rejects: own.filter((row) => row.role === ROLE.PACKAGING && payloadOf(row).outcome === OUTCOME.REJECTED).length,
      bagged: setDone || own.some((row) => row.role === ROLE.PACKAGING && row.status === ESCALATION_STATUS.RESOLVED && payloadOf(row).outcome !== OUTCOME.REJECTED),
    };
  });
  const sum = (pick: (path: UnitPath) => number) => paths.reduce((total, path) => total + pick(path), 0);
  const setStops = setRows.filter((row) => row.role === ROLE.MANUAL_REVIEWING).length;
  const setReturns = setRows.filter((row) => payloadOf(row).outcome === SET_OUTCOME.PROBLEM).length;
  return {
    trialId: program.trialId,
    flavor: program.flavor,
    seed: program.seed,
    verdict: shipped ? VERDICT.SHIPPED : VERDICT.STUCK,
    minutes,
    totals: {
      units: paths.length,
      bagged: paths.filter((path) => path.bagged).length,
      prints: sum((p) => p.prints),
      stops: sum((p) => p.stops) + setStops,
      rejects: sum((p) => p.rejects) + setReturns,
    },
    units: paths,
    ...(setRows.length ? { set: setRows.map((row) => setStepOf(row, frameRows)) } : {}),
    open: sorted.filter((row) => row.status === ESCALATION_STATUS.PENDING && row.role !== ROLE.TRIALS).map((row) => `${row.role}: ${row.description ?? ''}`),
    ...(notes ? { notes } : {}),
  };
}
