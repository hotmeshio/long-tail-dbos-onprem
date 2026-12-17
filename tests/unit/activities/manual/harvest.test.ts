import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const escalations = vi.hoisted(() => ({ searchByFacets: vi.fn(), bulkAssign: vi.fn(), cancel: vi.fn() }));
vi.mock('@hotmeshio/long-tail', () => ({ createClient: vi.fn(() => ({ escalations })) }));
vi.mock('../../../../src/config/workflow-bot', () => ({ workflowBotId: vi.fn(async () => 'bot-1') }));

import { claimFrames, readHarvest, withdrawFrames } from '../../../../src/activities/manual/harvest';
import { ROLE } from '../../../../src/modules/constants';
import { FRAME_VERDICT, PRINTER_VERDICT, WALK_MINUTES } from '../../../../src/modules/manual-line';

const SO = 'S-1002';
const PRINTS = [{ unitId: 'S-1002-A-1', attempt: 1 }, { unitId: 'S-1002-A-2', attempt: 2 }];
let clock = Date.parse('2026-12-17T10:00:00Z');
const frame = (id: string, unitId: string, attempt: number, status: string, answer?: Record<string, unknown>) => ({
  id, status, created_at: new Date((clock += 1000)).toISOString(), metadata: { salesOrderId: SO, unitId, attempt }, ...(answer ? { resolver_payload: JSON.stringify(answer) } : {}),
});
const rows = (...found: unknown[]) => ({ status: 200, data: { escalations: found } });
const GOOD = { frame: FRAME_VERDICT.GOOD, printer: PRINTER_VERDICT.KEEP };

beforeEach(() => {
  for (const mock of Object.values(escalations)) mock.mockReset();
  escalations.bulkAssign.mockResolvedValue({ status: 200, data: { assigned: 2 } });
  escalations.cancel.mockResolvedValue({ status: 200 });
});
afterEach(() => { vi.useRealTimers(); });

describe('claimFrames', () => {
  it("claims every frame row of the set for the walker, for the walk's time", async () => {
    escalations.searchByFacets.mockResolvedValue(rows(frame('f-1', 'S-1002-A-1', 1, 'pending'), frame('f-2', 'S-1002-A-2', 2, 'pending')));
    expect(await claimFrames({ salesOrderId: SO, prints: PRINTS, walker: 'hana' })).toBe(2);
    expect(escalations.searchByFacets).toHaveBeenCalledWith({ role: ROLE.PRINT_HARVESTING, facets: { salesOrderId: SO }, limit: 100 });
    expect(escalations.bulkAssign).toHaveBeenCalledWith({
      query: { role: ROLE.PRINT_HARVESTING, facets: { salesOrderId: SO } }, targetUserId: 'hana', durationMinutes: WALK_MINUTES,
    });
  });

  it('looks again while a printer has yet to open its frame row', async () => {
    vi.useFakeTimers();
    escalations.searchByFacets
      .mockResolvedValueOnce(rows(frame('f-1', 'S-1002-A-1', 1, 'pending')))
      .mockResolvedValueOnce(rows(frame('f-1', 'S-1002-A-1', 1, 'pending'), frame('f-2', 'S-1002-A-2', 2, 'pending')));
    const claimed = claimFrames({ salesOrderId: SO, prints: PRINTS, walker: 'hana' });
    await vi.advanceTimersByTimeAsync(1_000);
    await claimed;
    expect(escalations.searchByFacets).toHaveBeenCalledTimes(2);
    expect(escalations.bulkAssign).toHaveBeenCalledTimes(1);
  });

  it('throws when the claim is refused', async () => {
    escalations.searchByFacets.mockResolvedValue(rows(frame('f-1', 'S-1002-A-1', 1, 'pending'), frame('f-2', 'S-1002-A-2', 2, 'pending')));
    escalations.bulkAssign.mockResolvedValue({ status: 403, error: 'forbidden' });
    await expect(claimFrames({ salesOrderId: SO, prints: PRINTS, walker: 'hana' })).rejects.toThrow(`claim the frames of ${SO}: forbidden`);
  });
});

describe('readHarvest', () => {
  it('reads each print from its own latest row: good, turned down with why, or not yet answered', async () => {
    escalations.searchByFacets.mockResolvedValue(rows(
      frame('old', 'S-1002-A-2', 1, 'resolved', { frame: FRAME_VERDICT.BAD, failReason: 'warping' }),
      frame('f-1', 'S-1002-A-1', 1, 'resolved', GOOD),
      frame('f-2', 'S-1002-A-2', 2, 'resolved', { frame: FRAME_VERDICT.BAD, failReason: 'layer-shift', printer: PRINTER_VERDICT.REPAIR }),
    ));
    expect(await readHarvest({ salesOrderId: SO, prints: PRINTS })).toEqual({ pending: [], failed: ['S-1002-A-2'], reasons: { 'S-1002-A-2': 'layer-shift' } });
  });

  it('counts a print still pending, or whose row has yet to open, as not answered', async () => {
    escalations.searchByFacets.mockResolvedValue(rows(frame('f-1', 'S-1002-A-1', 1, 'pending')));
    expect((await readHarvest({ salesOrderId: SO, prints: PRINTS })).pending).toEqual(['S-1002-A-1', 'S-1002-A-2']);
  });

  it('turns down a frame whose row was cancelled or expired: it never reached the bag', async () => {
    escalations.searchByFacets.mockResolvedValue(rows(frame('f-1', 'S-1002-A-1', 1, 'cancelled'), frame('f-2', 'S-1002-A-2', 2, 'expired')));
    expect(await readHarvest({ salesOrderId: SO, prints: PRINTS })).toEqual({
      pending: [], failed: ['S-1002-A-1', 'S-1002-A-2'], reasons: { 'S-1002-A-1': 'cancelled', 'S-1002-A-2': 'expired' },
    });
  });

  it('throws when the frames cannot be read', async () => {
    escalations.searchByFacets.mockResolvedValue({ status: 500, error: 'boom' });
    await expect(readHarvest({ salesOrderId: SO, prints: PRINTS })).rejects.toThrow(`read the frames of ${SO}: boom`);
  });
});

describe('withdrawFrames', () => {
  it('cancels only the frame rows still open, counting those cancelled', async () => {
    escalations.searchByFacets.mockResolvedValue(rows(frame('f-1', 'S-1002-A-1', 1, 'resolved', GOOD), frame('f-2', 'S-1002-A-2', 2, 'pending'), frame('f-3', 'S-1002-A-3', 1, 'pending')));
    escalations.cancel.mockResolvedValueOnce({ status: 200 }).mockResolvedValueOnce({ status: 409 });
    expect(await withdrawFrames({ salesOrderId: SO })).toBe(1);
    expect(escalations.cancel.mock.calls).toEqual([[{ id: 'f-2' }], [{ id: 'f-3' }]]);
  });
});
