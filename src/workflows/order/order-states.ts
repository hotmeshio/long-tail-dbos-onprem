import { ORDER_STEP, OUTCOME, PRINT_ATTEMPTS, type OrderStep, type Outcome } from '../../modules/constants';

/** How one stage of an order ended. */
export interface StageResult {
  done: boolean;
  notes?: string;
  plateId?: string;
}

/** Where an order stands on the floor. `attempt` counts its prints. */
export interface OrderState {
  step: OrderStep;
  attempt: number;
  carrierId?: string;
  serialNumber?: string;
  stoppedAt?: OrderStep;
  reason?: string;
}

/** What a machine or a person resolves an order's need with. */
export interface NeedResolution {
  outcome?: Outcome;
  carrierId?: string | null;
  serialNumber?: string;
  code?: string;
  next?: OrderStep;
  note?: string;
}

const AFTER: Partial<Record<OrderStep, OrderStep>> = {
  [ORDER_STEP.EDGING]: ORDER_STEP.MOUNTING,
  [ORDER_STEP.MOUNTING]: ORDER_STEP.INSPECTING,
  [ORDER_STEP.INSPECTING]: ORDER_STEP.PACK,
};

const FIRST: OrderState = { step: ORDER_STEP.PRINTING, attempt: 1 };

export function firstOrderState(): OrderState {
  return { ...FIRST };
}

/** Whether a station works the step. */
export function isAtStation(step: OrderStep): boolean {
  return step in AFTER;
}

export function isFinal(step: OrderStep): boolean {
  return step === ORDER_STEP.PACK || step === ORDER_STEP.SCRAP;
}

function review(state: OrderState, reason: string): OrderState {
  return { ...state, step: ORDER_STEP.REVIEWER, stoppedAt: state.step, reason };
}

function reprint(state: OrderState, reason: string): OrderState {
  const attempt = state.attempt + 1;
  if (attempt > PRINT_ATTEMPTS) return review({ ...state, step: ORDER_STEP.PRINTING }, reason);
  return { step: ORDER_STEP.PRINTING, attempt };
}

function afterReview(state: OrderState, resolution: NeedResolution | null | false): OrderState {
  if (!resolution || !resolution.next) return { ...state, step: ORDER_STEP.SCRAP, reason: state.reason ?? 'review closed' };
  if (resolution.next === ORDER_STEP.PRINTING) return { step: ORDER_STEP.PRINTING, attempt: 1 };
  return { ...state, step: resolution.next, ...(resolution.note ? { reason: resolution.note } : {}) };
}

/**
 * The order's next state, from how its current need ended: a resolution, a
 * cancellation (null) or an expiry (false).
 */
export function nextOrderState(state: OrderState, resolution: NeedResolution | null | false): OrderState {
  if (state.step === ORDER_STEP.REVIEWER) return afterReview(state, resolution);
  if (!resolution) return review(state, resolution === null ? 'the need was cancelled' : 'the need expired');

  const code = resolution.code ?? resolution.note ?? 'failed';
  if (state.step === ORDER_STEP.PRINTING) {
    if (resolution.outcome === OUTCOME.DONE && resolution.carrierId) {
      return { step: ORDER_STEP.EDGING, attempt: state.attempt, carrierId: resolution.carrierId, serialNumber: resolution.serialNumber };
    }
    return reprint(state, code);
  }
  if (resolution.outcome === OUTCOME.LOST) return reprint(state, code);
  const next = AFTER[state.step];
  if (resolution.outcome === OUTCOME.DONE && next) return { ...state, step: next };
  return review(state, code);
}

/** A need reads as the order needing its step: `T-8407 needs edging`. */
export const needDescription = (orderId: string, step: string) => `${orderId} needs ${step}`;
