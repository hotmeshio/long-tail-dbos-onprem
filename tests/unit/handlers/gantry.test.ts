import { beforeEach, describe, expect, it, vi } from 'vitest';

const gantry = vi.hoisted(() => ({ nestFromUnload: vi.fn(async () => null), exitFromNest: vi.fn(async () => ({ released: true })), settleReported: vi.fn(async () => ({})) }));
vi.mock('../../../src/activities/gantry', () => gantry);
vi.mock('../../../src/activities/escalations/plates', () => ({ answerPlate: vi.fn(), closePlateInPlace: vi.fn() }));

import { gantryHandlers } from '../../../src/handlers/gantry';
import { HANDLER } from '../../../src/modules/constants';

const input = (event: Record<string, unknown>) => ({ kind: 'notice', siteId: 'site-1', lineId: 'gantry', machineId: 'gantry-01', ref: 'r-1', event, signal: new AbortController().signal }) as any;
const MESSAGE_OF = (event: Record<string, unknown>) => ({ siteId: 'site-1', lineId: 'gantry', machineId: 'gantry-01', ref: 'r-1', event });

beforeEach(() => {
  for (const fn of Object.values(gantry)) fn.mockClear();
});

describe('gantryHandlers', () => {
  it("records an unload, an exit and an unasked state in the site's record of the nest, in place", async () => {
    const event = { carrier_id: 'PL-1' };
    expect(await gantryHandlers[HANDLER.GANTRY_UNLOAD](input(event))).toEqual({ recorded: true });
    expect(await gantryHandlers[HANDLER.GANTRY_EXIT](input(event))).toEqual({ recorded: true });
    expect(await gantryHandlers[HANDLER.GANTRY_STATE](input({ state_known: false }))).toEqual({ recorded: true });
    expect(gantry.nestFromUnload).toHaveBeenCalledWith(MESSAGE_OF(event));
    expect(gantry.exitFromNest).toHaveBeenCalledWith(MESSAGE_OF(event));
    expect(gantry.settleReported).toHaveBeenCalledWith(MESSAGE_OF({ state_known: false }));
  });

  it('lets a failure through to the gateway', async () => {
    gantry.exitFromNest.mockRejectedValueOnce(new Error('knowledge down'));
    await expect(gantryHandlers[HANDLER.GANTRY_EXIT](input({ carrier_id: 'PL-1' }))).rejects.toThrow('knowledge down');
  });
});
