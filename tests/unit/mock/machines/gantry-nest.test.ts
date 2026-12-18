import { describe, expect, it } from 'vitest';

import { NEST_CONTENT } from '../../../../src/fleets/spec';
import { NEST_DEFAULTS, Nest } from '../../../../mock/machines/gantry-nest';

function nest(settings = NEST_DEFAULTS) {
  let n = 0;
  return new Nest(settings, () => `PL-B${++n}`);
}
const plate = (i: number) => ({ carrierId: `PL-${i}`, actionId: `a-${i}`, processJobId: `job~U-${i}`, productId: `U-${i}` });

/** One swap: the printed plate into the empty slot, a blank out. */
function swap(on: Nest, i: number): string {
  on.takePrinted(plate(i));
  return on.takeBlank();
}

describe('Nest', () => {
  it('starts refilled: five blanks and the one empty slot a swap needs', () => {
    const fresh = nest();
    expect([fresh.capacity, fresh.blanks(), fresh.free(), fresh.printed()]).toEqual([6, 5, 1, []]);
  });

  it('swaps five times on its blanks, then takes the sixth plate with no blank left, so that bed stays bare', () => {
    const on = nest();
    expect([1, 2, 3, 4, 5].map((i) => swap(on, i))).toEqual(['PL-B1', 'PL-B2', 'PL-B3', 'PL-B4', 'PL-B5']);
    expect([on.blanks(), on.free(), on.printed().length]).toEqual([0, 1, 5]);
    on.takePrinted(plate(6));
    expect([on.blanks(), on.free(), on.printed().length]).toEqual([0, 0, 6]);
    expect(() => on.takePrinted(plate(7))).toThrow('the nest has no empty slot');
    expect(() => on.takeBlank()).toThrow('the nest has no blank');
  });

  it('releases its printed plates oldest first, then refills to five blanks from the magazine', () => {
    const on = nest({ slots: 6, blanksAfterRefill: 5, magazine: 7 });
    [1, 2, 3].forEach((i) => swap(on, i));
    expect(on.release().map((slot) => slot.carrierId)).toEqual(['PL-1', 'PL-2', 'PL-3']);
    expect(on.printed()).toEqual([]);
    expect(on.refill()).toBe(2);
    expect([on.blanks(), on.free(), on.magazine]).toEqual([4, 2, 0]);
  });

  it('forgets which plates it holds after a restart, and takes their names back in order', () => {
    const on = nest();
    [1, 2].forEach((i) => swap(on, i));
    on.forget();
    expect(on.known).toBe(false);
    expect(on.printed().map((slot) => slot.carrierId)).toEqual([null, null]);
    on.restore([plate(1), plate(2)]);
    expect(on.known).toBe(true);
    expect(on.printed().map((slot) => [slot.carrierId, slot.productId])).toEqual([['PL-1', 'U-1'], ['PL-2', 'U-2']]);
  });

  it('says itself slot by slot, naming the action and print of each printed plate', () => {
    const on = nest({ slots: 3, blanksAfterRefill: 2, magazine: Number.POSITIVE_INFINITY });
    swap(on, 1);
    const summary = on.summary();
    expect(summary.map((slot) => slot.content)).toEqual([NEST_CONTENT.EMPTY, NEST_CONTENT.BLANK, NEST_CONTENT.PRINTED]);
    expect(summary[1]).toEqual({ slot: 2, content: NEST_CONTENT.BLANK, carrier_id: 'PL-B2' });
    expect(summary[2]).toMatchObject({ slot: 3, carrier_id: 'PL-1', action_id: 'a-1', process_job_id: 'job~U-1', product_id: 'U-1', unloaded_at: expect.any(String) });
  });
});
