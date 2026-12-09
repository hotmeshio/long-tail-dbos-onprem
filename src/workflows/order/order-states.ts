import { ORDER_STEP, OUTCOME, PRINT_ATTEMPTS, TRIGGER, type OrderStep, type Outcome } from '../../modules/constants';

/** Where a unit stands on the floor. `attempt` counts its prints; `serialNumber` is the printer reserved for its next print. */
export interface OrderState {
  step: OrderStep;
  attempt: number;
  serialNumber?: string;
  carrierId?: string;
  /** The unit's next reservation is a reprint, so it is served ahead of first prints. */
  reprint?: boolean;
  stoppedAt?: OrderStep;
  reason?: string;
}

/** What a broker, a machine or a person resolves a unit's wait with. */
export interface NeedResolution {
  outcome?: Outcome;
  carrierId?: string | null;
  /** Harvest: the plate the gantry read at pick, and the plate the site expected when they differ. */
  pickedCarrierId?: string | null;
  expectedCarrierId?: string | null;
  serialNumber?: string;
  code?: string;
  next?: OrderStep;
  note?: string;
  /** Prioritizing: the line and the printers reserved, one per unit asked for. */
  lineId?: string;
  printers?: string[];
  /** Packaging, rejected: why, and where the unit goes back to. */
  reason?: string;
  returnTo?: OrderStep;
  /** Packaging: `count` when the bag scan completed the unit's slot, `resolve` when a person answered the form. */
  $accumulated?: Array<{ itemKey: string }>;
  $trigger?: string;
}

const AFTER: Partial<Record<OrderStep, OrderStep>> = {
  [ORDER_STEP.EDGING]: ORDER_STEP.MOUNTING,
  [ORDER_STEP.MOUNTING]: ORDER_STEP.INSPECTING,
  [ORDER_STEP.INSPECTING]: ORDER_STEP.PACKAGING,
};

/** Where a rejected unit or a reviewer may send a unit back to. */
export const RETURN_STEPS: readonly OrderStep[] = [ORDER_STEP.PRINTING, ORDER_STEP.EDGING, ORDER_STEP.MOUNTING, ORDER_STEP.INSPECTING];

/** A unit starts at printing on the printer its sales order reserved. */
export function firstOrderState(serialNumber: string): OrderState {
  return { step: ORDER_STEP.PRINTING, attempt: 1, serialNumber };
}

/** Whether a station works the step. */
export function isAtStation(step: OrderStep): boolean {
  return step in AFTER;
}

export function isFinal(step: OrderStep): boolean {
  return step === ORDER_STEP.BAGGED;
}

function review(state: OrderState, reason: string): OrderState {
  return { ...state, step: ORDER_STEP.REVIEWER, stoppedAt: state.step, reason };
}

/** Ask for one printer again: a reprint after a failed or rejected print, served first. */
function reprint(state: OrderState, reason: string, counted = true): OrderState {
  const attempt = counted ? state.attempt + 1 : state.attempt;
  if (attempt > PRINT_ATTEMPTS) return review({ ...state, step: ORDER_STEP.PRINTING }, reason);
  return { step: ORDER_STEP.PRIORITIZING, attempt, reprint: true, reason };
}

/** A unit leaves a reviewer for the step they chose. With no choice, it is made again. */
function afterReview(state: OrderState, resolution: NeedResolution | null | false): OrderState {
  const next = resolution ? resolution.next : undefined;
  if (!next || next === ORDER_STEP.PRINTING) return { step: ORDER_STEP.PRIORITIZING, attempt: 1, reprint: true, reason: state.reason };
  return { ...state, step: next, ...(resolution && resolution.note ? { reason: resolution.note } : {}) };
}

/** Only the bag scan puts a unit in the bag; a form answer is a rejection or goes to a reviewer. */
function afterPackaging(state: OrderState, resolution: NeedResolution): OrderState {
  if (resolution.$trigger === TRIGGER.COUNT) return { ...state, step: ORDER_STEP.BAGGED };
  if (resolution.outcome !== OUTCOME.REJECTED) return review(state, 'packaging was answered without a bag scan');
  const reason = resolution.reason ?? resolution.note ?? 'rejected at final inspection';
  const back = resolution.returnTo && RETURN_STEPS.includes(resolution.returnTo) ? resolution.returnTo : ORDER_STEP.PRINTING;
  if (back === ORDER_STEP.PRINTING) return reprint(state, reason);
  return { ...state, step: back, reason };
}

/**
 * The unit's next state, from how its current wait ended: a resolution, a
 * cancellation (null) or an expiry (false).
 */
export function nextOrderState(state: OrderState, resolution: NeedResolution | null | false): OrderState {
  if (state.step === ORDER_STEP.REVIEWER) return afterReview(state, resolution);
  if (!resolution) return review(state, resolution === null ? `the ${state.step} wait was cancelled` : `the ${state.step} wait expired`);

  if (state.step === ORDER_STEP.PRIORITIZING) {
    const serialNumber = resolution.printers?.[0];
    if (!serialNumber) return review(state, 'no printer was reserved');
    return { step: ORDER_STEP.PRINTING, attempt: state.attempt, serialNumber };
  }
  if (state.step === ORDER_STEP.PACKAGING) return afterPackaging(state, resolution);

  const code = resolution.code ?? resolution.note ?? 'failed';
  if (state.step === ORDER_STEP.PRINTING) {
    if (resolution.outcome === OUTCOME.DONE && resolution.carrierId) {
      return { step: ORDER_STEP.EDGING, attempt: state.attempt, carrierId: resolution.carrierId, serialNumber: resolution.serialNumber };
    }
    // The reservation lapsed before the print started: ask again, as the same attempt.
    if (resolution.outcome === OUTCOME.UNRESERVED) return { step: ORDER_STEP.PRIORITIZING, attempt: state.attempt, reprint: state.reprint, reason: code };
    return reprint(state, code);
  }
  if (resolution.outcome === OUTCOME.LOST) return reprint(state, code);
  const next = AFTER[state.step];
  if (resolution.outcome === OUTCOME.DONE && next) return { ...state, step: next };
  return review(state, code);
}

/** A need reads as the unit needing its step: `T-8410-1 needs edging`. */
export const needDescription = (unitId: string, step: string) => `${unitId} needs ${step}`;
