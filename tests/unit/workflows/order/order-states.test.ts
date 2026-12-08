import { describe, expect, it } from 'vitest';

import { ORDER_STEP, OUTCOME, PRINT_ATTEMPTS } from '../../../../src/modules/constants';
import { needDescription, firstOrderState, isAtStation, isFinal, nextOrderState, type OrderState } from '../../../../src/workflows/order/order-states';

const { PRINTING, EDGING, MOUNTING, INSPECTING, REVIEWER, PACK, SCRAP } = ORDER_STEP;
const PLATE = { carrierId: 'PLT-7', serialNumber: 'PRN-001' };
const printing = (attempt = 1): OrderState => ({ step: PRINTING, attempt });
const at = (step: OrderState['step'], overrides: Partial<OrderState> = {}): OrderState => ({ step, attempt: 1, ...PLATE, ...overrides });
const reviewer = (overrides: Partial<OrderState> = {}) => at(REVIEWER, { stoppedAt: EDGING, reason: 'E-12', ...overrides });

describe('the first state and the final steps', () => {
  it('starts every order at its first print, each with its own state', () => {
    expect(firstOrderState()).toEqual({ step: PRINTING, attempt: 1 });
    expect(firstOrderState()).not.toBe(firstOrderState());
  });

  it('ends at the pack bench or the scrap bin', () => {
    expect([PACK, SCRAP].map(isFinal)).toEqual([true, true]);
    expect([PRINTING, EDGING, MOUNTING, INSPECTING, REVIEWER].map(isFinal)).toEqual([false, false, false, false, false]);
  });

  it('names the steps a station works', () => {
    expect([EDGING, MOUNTING, INSPECTING].map(isAtStation)).toEqual([true, true, true]);
    expect([PRINTING, REVIEWER, PACK, SCRAP].map(isAtStation)).toEqual([false, false, false, false]);
  });
});

describe('an order that is printing', () => {
  it('moves to edging on the plate and the printer that printed it', () => {
    expect(nextOrderState(printing(2), { outcome: OUTCOME.DONE, ...PLATE })).toEqual({ step: EDGING, attempt: 2, ...PLATE });
  });

  it('prints again after a failed print, or a done print with no plate', () => {
    expect(nextOrderState(printing(), { outcome: OUTCOME.FAILED, code: 'HMS-0300' })).toEqual(printing(2));
    expect(nextOrderState(printing(), { outcome: OUTCOME.DONE, carrierId: null })).toEqual(printing(2));
  });

  it('goes to review once its print attempts are spent, with the reason', () => {
    const last = printing(PRINT_ATTEMPTS);
    expect(nextOrderState(last, { outcome: OUTCOME.FAILED, code: 'HMS-0300', note: 'spaghetti' }))
      .toEqual({ step: REVIEWER, attempt: PRINT_ATTEMPTS, stoppedAt: PRINTING, reason: 'HMS-0300' });
    expect(nextOrderState(last, { outcome: OUTCOME.FAILED, note: 'spaghetti' }).reason).toBe('spaghetti');
    expect(nextOrderState(last, { outcome: OUTCOME.FAILED }).reason).toBe('failed');
  });
});

describe('an order at a station', () => {
  it.each([[EDGING, MOUNTING], [MOUNTING, INSPECTING], [INSPECTING, PACK]])('moves from %s to %s when the station is done', (step, next) => {
    expect(nextOrderState(at(step), { outcome: OUTCOME.DONE })).toEqual(at(next));
  });

  it('goes to review when the station fails, naming where it stopped', () => {
    expect(nextOrderState(at(MOUNTING), { outcome: OUTCOME.FAILED, code: 'M-4' }))
      .toEqual(at(REVIEWER, { stoppedAt: MOUNTING, reason: 'M-4' }));
  });

  it('prints again when the plate is lost, without the plate', () => {
    expect(nextOrderState(at(EDGING), { outcome: OUTCOME.LOST })).toEqual(printing(2));
  });

  it('goes to review when a lost plate has no print attempt left', () => {
    expect(nextOrderState(at(EDGING, { attempt: PRINT_ATTEMPTS }), { outcome: OUTCOME.LOST, note: 'dropped' }))
      .toEqual(at(REVIEWER, { attempt: PRINT_ATTEMPTS, stoppedAt: PRINTING, reason: 'dropped' }));
  });
});

describe('a need that ends with no answer', () => {
  it('goes to review when the need is cancelled', () => {
    expect(nextOrderState(printing(), null)).toEqual({ step: REVIEWER, attempt: 1, stoppedAt: PRINTING, reason: 'the need was cancelled' });
  });

  it('goes to review when the need expires', () => {
    expect(nextOrderState(at(INSPECTING), false)).toEqual(at(REVIEWER, { stoppedAt: INSPECTING, reason: 'the need expired' }));
  });
});

describe('an order in review', () => {
  it('starts over at a first print when sent back to printing', () => {
    expect(nextOrderState(reviewer({ attempt: PRINT_ATTEMPTS }), { next: PRINTING })).toEqual(printing(1));
  });

  it('goes where the reviewer sends it, on the same plate', () => {
    expect(nextOrderState(reviewer(), { next: MOUNTING })).toMatchObject({ step: MOUNTING, ...PLATE });
    expect(nextOrderState(reviewer(), { next: PACK }).step).toBe(PACK);
  });

  it('carries the note of the reviewer as the reason', () => {
    expect(nextOrderState(reviewer(), { next: SCRAP, note: 'cracked lens' })).toMatchObject({ step: SCRAP, reason: 'cracked lens' });
    expect(nextOrderState(reviewer(), { next: SCRAP })).toMatchObject({ step: SCRAP, reason: 'E-12' });
  });

  it('is scrapped when the review is cancelled, expires or names no next step', () => {
    for (const ended of [null, false, {}] as const) {
      expect(nextOrderState(reviewer(), ended)).toMatchObject({ step: SCRAP, reason: 'E-12' });
    }
    expect(nextOrderState(reviewer({ reason: undefined }), null).reason).toBe('review closed');
  });
});

describe('needDescription', () => {
  it('reads as the order needing its step', () => {
    expect(needDescription('T-8407', 'edging')).toBe('T-8407 needs edging');
    expect(needDescription('T-8407', 'printing')).toBe('T-8407 needs printing');
  });
});
