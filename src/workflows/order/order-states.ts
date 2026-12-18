import { firstStation, isStationOf, stepAfter, type LineRoute } from '../../floor/line-route';
import { ORDER_STEP, OUTCOME, TRIGGER, type OrderStep, type Outcome } from '../../modules/constants';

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
  /** Where the packer would send a rejected unit; the reviewer's form starts there. */
  suggested?: OrderStep;
}

/** What a broker, a machine or a person resolves a unit's wait with. */
export interface NeedResolution {
  outcome?: Outcome;
  carrierId?: string | null;
  /** Harvest: the plate the gantry read at pick, and the plate the site expected when they differ. */
  pickedCarrierId?: string | null;
  expectedCarrierId?: string | null;
  /** Gantry: a warning about the printer failed the action, so the printer needs a person, not another visit. */
  atPrinter?: boolean;
  serialNumber?: string;
  code?: string;
  next?: OrderStep;
  note?: string;
  /** Prioritizing: the line and the printers reserved, one per unit asked for. */
  line?: string;
  printers?: string[];
  /** Packaging, rejected: why, and where the unit goes back to. */
  reason?: string;
  returnTo?: OrderStep;
  /** Packaging: `count` when the bag scan completed the unit's slot, `resolve` when a person answered the form. */
  $accumulated?: Array<{ itemKey: string }>;
  $trigger?: string;
}

/** A unit starts at printing on the printer its sales order reserved. */
export function firstOrderState(serialNumber: string): OrderState {
  return { step: ORDER_STEP.PRINTING, attempt: 1, serialNumber };
}

/** Whether a station on the unit's route works the step. */
export function isAtStation(step: OrderStep, route: LineRoute): boolean {
  return isStationOf(route, step);
}

export function isFinal(step: OrderStep): boolean {
  return step === ORDER_STEP.BAGGED;
}

function review(state: OrderState, reason: string): OrderState {
  return { ...state, step: ORDER_STEP.AUTOMATED_REVIEWING, stoppedAt: state.step, reason };
}

/**
 * A unit leaves a reviewer only for the step they chose. Print again asks for
 * one printer, served ahead of first prints. A review that ends with no choice
 * is posted again.
 */
function afterReview(state: OrderState, resolution: NeedResolution | null | false): OrderState {
  const next = resolution ? resolution.next : undefined;
  if (!next) return state;
  const reason = resolution && resolution.note ? resolution.note : state.reason;
  if (next === ORDER_STEP.PRINTING) return { step: ORDER_STEP.PRIORITIZING, attempt: state.attempt + 1, reprint: true, reason };
  const moved: OrderState = { ...state, step: next, reason };
  delete moved.suggested;
  return moved;
}

/** Only the bag scan puts a unit in the bag; a rejection goes to a reviewer, with the packer's step suggested. */
function afterPackaging(state: OrderState, resolution: NeedResolution, route: LineRoute): OrderState {
  if (resolution.$trigger === TRIGGER.COUNT) return { ...state, step: ORDER_STEP.BAGGED };
  if (resolution.outcome !== OUTCOME.REJECTED) return review(state, 'packaging was answered without a bag scan');
  const reason = resolution.reason ?? resolution.note ?? 'rejected at final inspection';
  const returnable = route.returns.some((step) => step.value === resolution.returnTo);
  const suggested = resolution.returnTo && returnable ? resolution.returnTo : ORDER_STEP.PRINTING;
  return review({ ...state, suggested }, reason);
}

/**
 * The unit's next state, from how its current wait ended: a resolution, a
 * cancellation (null) or an expiry (false). A printed unit meets the route's
 * stations in order, then final inspection.
 */
export function nextOrderState(state: OrderState, resolution: NeedResolution | null | false, route: LineRoute): OrderState {
  if (state.step === ORDER_STEP.AUTOMATED_REVIEWING) return afterReview(state, resolution);
  if (!resolution) return review(state, resolution === null ? `the ${state.step} wait was cancelled` : `the ${state.step} wait expired`);

  if (state.step === ORDER_STEP.PRIORITIZING) {
    const serialNumber = resolution.printers?.[0];
    if (!serialNumber) return review(state, 'no printer was reserved');
    return { step: ORDER_STEP.PRINTING, attempt: state.attempt, serialNumber };
  }
  if (state.step === ORDER_STEP.PACKAGING) return afterPackaging(state, resolution, route);

  const code = resolution.code ?? resolution.note ?? 'failed';
  if (state.step === ORDER_STEP.PRINTING) {
    if (resolution.outcome === OUTCOME.DONE && resolution.carrierId) {
      return { step: firstStation(route), attempt: state.attempt, carrierId: resolution.carrierId, serialNumber: resolution.serialNumber };
    }
    // The reservation lapsed before the print started: ask again, as the same attempt.
    if (resolution.outcome === OUTCOME.UNRESERVED) return { step: ORDER_STEP.PRIORITIZING, attempt: state.attempt, reprint: state.reprint, reason: code };
    return review(state, code);
  }
  if (resolution.outcome === OUTCOME.DONE && isStationOf(route, state.step)) return { ...state, step: stepAfter(route, state.step) };
  return review(state, code);
}

/** A need reads as the unit needing its step: `T-8410-1 needs trimming`. */
export const needDescription = (unitId: string, step: string) => `${unitId} needs ${step}`;
