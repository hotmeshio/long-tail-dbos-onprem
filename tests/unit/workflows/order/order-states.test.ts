import { describe, expect, it } from 'vitest';

import { SITE_ROUTE, routeOf } from '../../../../src/floor/line-route';
import { ORDER_STEP, OUTCOME, PROCESS, TRIGGER } from '../../../../src/modules/constants';
import { firstOrderState, isAtStation, isFinal, needDescription, nextOrderState as nextOn, type NeedResolution, type OrderState } from '../../../../src/workflows/order/order-states';

const { PRIORITIZING, PRINTING, EDGING, MOUNTING, INSPECTING, PACKAGING, AUTOMATED_REVIEWING, BAGGED } = ORDER_STEP;
const PLATE = { carrierId: 'PLT-7', serialNumber: 'PRN-001' };
const printing = (attempt = 1, overrides: Partial<OrderState> = {}): OrderState => ({ step: PRINTING, attempt, serialNumber: 'PRN-001', ...overrides });
const at = (step: OrderState['step'], overrides: Partial<OrderState> = {}): OrderState => ({ step, attempt: 1, ...PLATE, ...overrides });
const reviewing = (overrides: Partial<OrderState> = {}) => at(AUTOMATED_REVIEWING, { stoppedAt: EDGING, reason: 'E-12', ...overrides });
const reprinting = (attempt: number, reason: string): OrderState => ({ step: PRIORITIZING, attempt, reprint: true, reason });
const nextOrderState = (state: OrderState, resolution: NeedResolution | null | false) => nextOn(state, resolution, SITE_ROUTE);

describe('the first state and the final step', () => {
  it('starts every unit at printing on the printer its sales order reserved', () => {
    expect(firstOrderState('PRN-002')).toEqual({ step: PRINTING, attempt: 1, serialNumber: 'PRN-002' });
    expect(firstOrderState('PRN-002')).not.toBe(firstOrderState('PRN-002'));
  });

  it('ends only in the bag', () => {
    expect(isFinal(BAGGED)).toBe(true);
    expect([PRIORITIZING, PRINTING, EDGING, MOUNTING, INSPECTING, PACKAGING, AUTOMATED_REVIEWING].some(isFinal)).toBe(false);
  });

  it('names the steps a station on the route works', () => {
    expect([MOUNTING, EDGING, INSPECTING].map((step) => isAtStation(step, SITE_ROUTE))).toEqual([true, true, true]);
    expect([PRIORITIZING, PRINTING, PACKAGING, AUTOMATED_REVIEWING, BAGGED].some((step) => isAtStation(step, SITE_ROUTE))).toBe(false);
  });

  it('runs the site route: mounting, edging, inspecting, with the choices a person may make in that order', () => {
    expect(SITE_ROUTE.stations).toEqual([MOUNTING, EDGING, INSPECTING]);
    expect(SITE_ROUTE.returns.map((step) => step.value)).toEqual([PRINTING, MOUNTING, EDGING, INSPECTING]);
    expect(SITE_ROUTE.steps.map((step) => step.value)).toEqual([PRINTING, MOUNTING, EDGING, INSPECTING, PACKAGING]);
  });
});

describe('a unit asking for a printer', () => {
  it('prints on the first printer reserved for it, as the same attempt', () => {
    const asking = reprinting(2, 'HMS-0300');
    expect(nextOrderState(asking, { line: 'line-01', printers: ['PRN-003'] })).toEqual({ step: PRINTING, attempt: 2, serialNumber: 'PRN-003' });
  });

  it('goes to review when no printer was reserved', () => {
    expect(nextOrderState(reprinting(2, 'x'), { line: 'line-01', printers: [] })).toMatchObject({ step: AUTOMATED_REVIEWING, stoppedAt: PRIORITIZING, reason: 'no printer was reserved' });
  });
});

describe('a unit that is printing', () => {
  it("moves to the route's first station, on the plate and the printer that printed it", () => {
    expect(nextOrderState(printing(2), { outcome: OUTCOME.DONE, ...PLATE })).toEqual({ step: MOUNTING, attempt: 2, ...PLATE });
    expect(nextOn(printing(2), { outcome: OUTCOME.DONE, ...PLATE }, routeOf([PROCESS.EDGING, PROCESS.INSPECTING]))).toMatchObject({ step: EDGING });
  });

  it('goes to review after a failed print or a done print with no plate, with the reason', () => {
    expect(nextOrderState(printing(), { outcome: OUTCOME.FAILED, code: 'HMS-0300', note: 'spaghetti' }))
      .toEqual({ ...printing(), step: AUTOMATED_REVIEWING, stoppedAt: PRINTING, reason: 'HMS-0300' });
    expect(nextOrderState(printing(), { outcome: OUTCOME.FAILED, note: 'spaghetti' }).reason).toBe('spaghetti');
    expect(nextOrderState(printing(), { outcome: OUTCOME.DONE, carrierId: null })).toMatchObject({ step: AUTOMATED_REVIEWING, stoppedAt: PRINTING, reason: 'failed' });
  });

  it('goes to review when its printer faults and the print is lost', () => {
    expect(nextOrderState(printing(2), { outcome: OUTCOME.LOST, code: 'door-open' })).toEqual({ ...printing(2), step: AUTOMATED_REVIEWING, stoppedAt: PRINTING, reason: 'door-open' });
  });

  it('asks again as the same attempt when its reservation lapsed', () => {
    expect(nextOrderState(printing(2, { reprint: true }), { outcome: OUTCOME.UNRESERVED, code: 'PRN-001 was not free' }))
      .toEqual({ step: PRIORITIZING, attempt: 2, reprint: true, reason: 'PRN-001 was not free' });
  });
});

describe('a unit at a station', () => {
  it.each([[MOUNTING, EDGING], [EDGING, INSPECTING], [INSPECTING, PACKAGING]])('moves from %s to %s when the station is done', (step, next) => {
    expect(nextOrderState(at(step), { outcome: OUTCOME.DONE })).toEqual(at(next));
  });

  it('goes to review when the station fails, naming where it stopped', () => {
    expect(nextOrderState(at(MOUNTING), { outcome: OUTCOME.FAILED, code: 'M-4' })).toEqual(at(AUTOMATED_REVIEWING, { stoppedAt: MOUNTING, reason: 'M-4' }));
  });

  it('goes to review when the plate is lost', () => {
    expect(nextOrderState(at(EDGING), { outcome: OUTCOME.LOST, code: 'dropped' })).toEqual(at(AUTOMATED_REVIEWING, { stoppedAt: EDGING, reason: 'dropped' }));
  });
});

describe('a unit at final inspection', () => {
  it('is bagged when the bag scan completes its slot', () => {
    expect(nextOrderState(at(PACKAGING), { $trigger: TRIGGER.COUNT, $accumulated: [{ itemKey: 'S-1001' }] })).toEqual(at(BAGGED));
  });

  it("goes to review when rejected, suggesting the packer's step, on the same plate", () => {
    expect(nextOrderState(at(PACKAGING), { outcome: OUTCOME.REJECTED, reason: 'cosmetic', returnTo: MOUNTING }))
      .toEqual(at(AUTOMATED_REVIEWING, { stoppedAt: PACKAGING, reason: 'cosmetic', suggested: MOUNTING }));
    expect(nextOrderState(at(PACKAGING), { outcome: OUTCOME.REJECTED, returnTo: PRINTING }))
      .toEqual(at(AUTOMATED_REVIEWING, { stoppedAt: PACKAGING, reason: 'rejected at final inspection', suggested: PRINTING }));
  });

  it('suggests printing when the rejection names no step it can go back to', () => {
    expect(nextOrderState(at(PACKAGING), { $trigger: TRIGGER.RESOLVE, outcome: OUTCOME.REJECTED, reason: 'fit' }).suggested).toBe(PRINTING);
    expect(nextOrderState(at(PACKAGING), { outcome: OUTCOME.REJECTED, returnTo: PACKAGING }).suggested).toBe(PRINTING);
    expect(nextOn(at(PACKAGING), { outcome: OUTCOME.REJECTED, returnTo: MOUNTING }, routeOf([PROCESS.EDGING])).suggested).toBe(PRINTING);
  });

  it('goes to review when answered without a bag scan or a rejection', () => {
    expect(nextOrderState(at(PACKAGING), { $trigger: TRIGGER.RESOLVE, outcome: OUTCOME.DONE }))
      .toEqual(at(AUTOMATED_REVIEWING, { stoppedAt: PACKAGING, reason: 'packaging was answered without a bag scan' }));
  });
});

describe('a wait that ends with no answer', () => {
  it('goes to review when the wait is cancelled', () => {
    expect(nextOrderState(printing(), null)).toEqual({ ...printing(), step: AUTOMATED_REVIEWING, stoppedAt: PRINTING, reason: 'the printing wait was cancelled' });
  });

  it('goes to review when the wait expires', () => {
    expect(nextOrderState(at(PACKAGING), false)).toEqual(at(AUTOMATED_REVIEWING, { stoppedAt: PACKAGING, reason: 'the packaging wait expired' }));
  });
});

describe('a unit in review', () => {
  it('asks for one printer as the next attempt when sent back to printing', () => {
    expect(nextOrderState(reviewing({ attempt: 2 }), { next: PRINTING })).toEqual(reprinting(3, 'E-12'));
    expect(nextOrderState(reviewing(), { next: PRINTING, note: 'warped' })).toEqual(reprinting(2, 'warped'));
  });

  it('goes where the reviewer sends it, on the same plate, with their note as the reason', () => {
    expect(nextOrderState(reviewing(), { next: MOUNTING })).toMatchObject({ step: MOUNTING, ...PLATE, reason: 'E-12' });
    expect(nextOrderState(reviewing(), { next: PACKAGING, note: 'looks fine' })).toMatchObject({ step: PACKAGING, reason: 'looks fine' });
  });

  it("leaves the packer's suggestion behind once the reviewer chooses", () => {
    expect(nextOrderState(reviewing({ suggested: MOUNTING }), { next: EDGING })).not.toHaveProperty('suggested');
  });

  it('stays in review, unchanged, when the review is cancelled, expires or names no next step', () => {
    const waiting = reviewing({ suggested: MOUNTING });
    for (const ended of [null, false, {}] as const) {
      expect(nextOrderState(waiting, ended)).toEqual(waiting);
    }
  });
});

describe('needDescription', () => {
  it('reads as the unit needing its step', () => {
    expect(needDescription('T-8410-1', 'edging')).toBe('T-8410-1 needs edging');
  });
});
