import { describe, expect, it } from 'vitest';

import { ORDER_STEP, OUTCOME, PRINT_ATTEMPTS, TRIGGER } from '../../../../src/modules/constants';
import { RETURN_STEPS, firstOrderState, isAtStation, isFinal, needDescription, nextOrderState, type OrderState } from '../../../../src/workflows/order/order-states';

const { PRIORITIZING, PRINTING, EDGING, MOUNTING, INSPECTING, PACKAGING, REVIEWER, BAGGED } = ORDER_STEP;
const PLATE = { carrierId: 'PLT-7', serialNumber: 'PRN-001' };
const printing = (attempt = 1, overrides: Partial<OrderState> = {}): OrderState => ({ step: PRINTING, attempt, serialNumber: 'PRN-001', ...overrides });
const at = (step: OrderState['step'], overrides: Partial<OrderState> = {}): OrderState => ({ step, attempt: 1, ...PLATE, ...overrides });
const reviewer = (overrides: Partial<OrderState> = {}) => at(REVIEWER, { stoppedAt: EDGING, reason: 'E-12', ...overrides });
const reprinting = (attempt: number, reason: string): OrderState => ({ step: PRIORITIZING, attempt, reprint: true, reason });

describe('the first state and the final step', () => {
  it('starts every unit at printing on the printer its sales order reserved', () => {
    expect(firstOrderState('PRN-002')).toEqual({ step: PRINTING, attempt: 1, serialNumber: 'PRN-002' });
    expect(firstOrderState('PRN-002')).not.toBe(firstOrderState('PRN-002'));
  });

  it('ends only in the bag', () => {
    expect(isFinal(BAGGED)).toBe(true);
    expect([PRIORITIZING, PRINTING, EDGING, MOUNTING, INSPECTING, PACKAGING, REVIEWER].some(isFinal)).toBe(false);
  });

  it('names the steps a station works', () => {
    expect([EDGING, MOUNTING, INSPECTING].map(isAtStation)).toEqual([true, true, true]);
    expect([PRIORITIZING, PRINTING, PACKAGING, REVIEWER, BAGGED].some(isAtStation)).toBe(false);
  });

  it('names where a unit may be sent back to', () => {
    expect(RETURN_STEPS).toEqual([PRINTING, EDGING, MOUNTING, INSPECTING]);
  });
});

describe('a unit asking for a printer', () => {
  it('prints on the first printer reserved for it, as the same attempt', () => {
    const asking = reprinting(2, 'HMS-0300');
    expect(nextOrderState(asking, { lineId: 'line-01', printers: ['PRN-003'] })).toEqual({ step: PRINTING, attempt: 2, serialNumber: 'PRN-003' });
  });

  it('goes to review when no printer was reserved', () => {
    expect(nextOrderState(reprinting(2, 'x'), { lineId: 'line-01', printers: [] })).toMatchObject({ step: REVIEWER, stoppedAt: PRIORITIZING, reason: 'no printer was reserved' });
  });
});

describe('a unit that is printing', () => {
  it('moves to edging on the plate and the printer that printed it', () => {
    expect(nextOrderState(printing(2), { outcome: OUTCOME.DONE, ...PLATE })).toEqual({ step: EDGING, attempt: 2, ...PLATE });
  });

  it('asks for a printer again, first in line, after a failed print or a done print with no plate', () => {
    expect(nextOrderState(printing(), { outcome: OUTCOME.FAILED, code: 'HMS-0300' })).toEqual(reprinting(2, 'HMS-0300'));
    expect(nextOrderState(printing(), { outcome: OUTCOME.DONE, carrierId: null })).toEqual(reprinting(2, 'failed'));
  });

  it('asks again as the same attempt when its reservation lapsed', () => {
    expect(nextOrderState(printing(2, { reprint: true }), { outcome: OUTCOME.UNRESERVED, code: 'PRN-001 was not free' }))
      .toEqual({ step: PRIORITIZING, attempt: 2, reprint: true, reason: 'PRN-001 was not free' });
  });

  it('goes to review once its print attempts are spent, with the reason', () => {
    const last = printing(PRINT_ATTEMPTS);
    expect(nextOrderState(last, { outcome: OUTCOME.FAILED, code: 'HMS-0300', note: 'spaghetti' }))
      .toEqual({ ...last, step: REVIEWER, stoppedAt: PRINTING, reason: 'HMS-0300' });
    expect(nextOrderState(last, { outcome: OUTCOME.FAILED, note: 'spaghetti' }).reason).toBe('spaghetti');
  });
});

describe('a unit at a station', () => {
  it.each([[EDGING, MOUNTING], [MOUNTING, INSPECTING], [INSPECTING, PACKAGING]])('moves from %s to %s when the station is done', (step, next) => {
    expect(nextOrderState(at(step), { outcome: OUTCOME.DONE })).toEqual(at(next));
  });

  it('goes to review when the station fails, naming where it stopped', () => {
    expect(nextOrderState(at(MOUNTING), { outcome: OUTCOME.FAILED, code: 'M-4' })).toEqual(at(REVIEWER, { stoppedAt: MOUNTING, reason: 'M-4' }));
  });

  it('is printed again when the plate is lost', () => {
    expect(nextOrderState(at(EDGING), { outcome: OUTCOME.LOST, code: 'dropped' })).toEqual(reprinting(2, 'dropped'));
  });
});

describe('a unit at final inspection', () => {
  it('is bagged when the bag scan completes its slot', () => {
    expect(nextOrderState(at(PACKAGING), { $trigger: TRIGGER.COUNT, $accumulated: [{ itemKey: 'S-1001' }] })).toEqual(at(BAGGED));
  });

  it('is printed again when rejected with no station named, or back to printing', () => {
    expect(nextOrderState(at(PACKAGING), { $trigger: TRIGGER.RESOLVE, outcome: OUTCOME.REJECTED, reason: 'fit' })).toEqual(reprinting(2, 'fit'));
    expect(nextOrderState(at(PACKAGING), { outcome: OUTCOME.REJECTED, returnTo: PRINTING })).toEqual(reprinting(2, 'rejected at final inspection'));
  });

  it('goes back to the station a rejection names, on the same plate', () => {
    expect(nextOrderState(at(PACKAGING), { outcome: OUTCOME.REJECTED, reason: 'cosmetic', returnTo: MOUNTING })).toEqual(at(MOUNTING, { reason: 'cosmetic' }));
  });

  it('is printed again for a return step it cannot go back to', () => {
    expect(nextOrderState(at(PACKAGING), { outcome: OUTCOME.REJECTED, returnTo: PACKAGING }).step).toBe(PRIORITIZING);
  });

  it('goes to review when answered without a bag scan or a rejection', () => {
    expect(nextOrderState(at(PACKAGING), { $trigger: TRIGGER.RESOLVE, outcome: OUTCOME.DONE }))
      .toEqual(at(REVIEWER, { stoppedAt: PACKAGING, reason: 'packaging was answered without a bag scan' }));
  });
});

describe('a wait that ends with no answer', () => {
  it('goes to review when the wait is cancelled', () => {
    expect(nextOrderState(printing(), null)).toEqual({ ...printing(), step: REVIEWER, stoppedAt: PRINTING, reason: 'the printing wait was cancelled' });
  });

  it('goes to review when the wait expires', () => {
    expect(nextOrderState(at(PACKAGING), false)).toEqual(at(REVIEWER, { stoppedAt: PACKAGING, reason: 'the packaging wait expired' }));
  });
});

describe('a unit in review', () => {
  it('is printed again from a first attempt when sent back to printing', () => {
    expect(nextOrderState(reviewer({ attempt: PRINT_ATTEMPTS }), { next: PRINTING })).toEqual({ step: PRIORITIZING, attempt: 1, reprint: true, reason: 'E-12' });
  });

  it('goes where the reviewer sends it, on the same plate, with their note as the reason', () => {
    expect(nextOrderState(reviewer(), { next: MOUNTING })).toMatchObject({ step: MOUNTING, ...PLATE, reason: 'E-12' });
    expect(nextOrderState(reviewer(), { next: PACKAGING, note: 'looks fine' })).toMatchObject({ step: PACKAGING, reason: 'looks fine' });
  });

  it('is made again when the review is cancelled, expires or names no next step', () => {
    for (const ended of [null, false, {}] as const) {
      expect(nextOrderState(reviewer(), ended)).toEqual({ step: PRIORITIZING, attempt: 1, reprint: true, reason: 'E-12' });
    }
  });
});

describe('needDescription', () => {
  it('reads as the unit needing its step', () => {
    expect(needDescription('T-8410-1', 'edging')).toBe('T-8410-1 needs edging');
  });
});
