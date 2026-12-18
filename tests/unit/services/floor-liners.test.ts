import { describe, expect, it, vi } from 'vitest';

import { glueLinerOf } from '../../../src/fleets/station/catalog';
import { tutorialFloor } from '../../../src/floor/tutorial-floor';
import { registerFloorLiners } from '../../../src/services/floor-liners';

describe('registerFloorLiners', () => {
  it('registers a liner for each station that glues, good for 30 days from now', async () => {
    const register = vi.fn(async () => ({}) as never);
    const now = new Date('2026-12-17T16:00:00.000Z');
    expect(await registerFloorLiners(tutorialFloor, register, now)).toEqual([glueLinerOf('mount-01')]);
    expect(register).toHaveBeenCalledWith({ linerId: 'LINER-mount-01', lotNumber: 'AD-2612-01', mixedAt: now.toISOString(), validUntil: '2027-01-16T16:00:00.000Z' });
  });
});
