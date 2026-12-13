import { describe, expect, it } from 'vitest';

import { prioritizeDemand } from '../../../../src/brokers/prioritizing/prioritize-demand';
import type { BrokerRow } from '../../../../src/brokers/rows';
import { ESCALATION_STATUS, ESCALATION_TYPE, PRINTER_STATE, RESERVATION_MINUTES, ROLE } from '../../../../src/modules/constants';
import { fakeBrokerContext, page } from '../../../helpers/fake-broker-context';

const PAGE = 50;
const LINES = ['line-01', 'line-02'];
const PROFILE = { printerModel: 'P1S', filament: 'PLA', nozzle: '0.4' };

const demand = (id: string, printers: number, metadata: Record<string, unknown> = {}, created = '2026-01-01T00:00:00Z'): BrokerRow => ({
  id, priority: 3, created_at: created, metadata: { ownerId: id, printers, ...PROFILE, reprint: false, ...metadata },
});
const idle = (n: number): BrokerRow => ({ id: `idle-${n}`, metadata: { serialNumber: `PRN-00${n}` } });
const claimed = (...rows: BrokerRow[]) => ({ status: 200, data: { claimed: rows } });

/** A floor whose claims answer per line: the printers claimed there, or none. */
function floor(demands: BrokerRow[], byLine: Record<string, BrokerRow[]> = {}) {
  const fake = fakeBrokerContext({ [ROLE.PRIORITIZING]: page(demands) });
  fake.escalations.claimByFacets.mockImplementation(async (input: Record<string, any>) => {
    const rows = byLine[input.query.facets.line] ?? [];
    return claimed(...(rows.length >= input.limit ? rows.slice(0, input.limit) : []));
  });
  return fake;
}

const claimLines = (calls: unknown[][]) => calls.map(([input]) => (input as { query: { facets: { line: string } } }).query.facets.line);

describe('prioritizeDemand', () => {
  it('reads the open requests for printers', async () => {
    const { ctx, escalations } = floor([]);
    expect(await prioritizeDemand(LINES)(ctx)).toEqual({ again: false, counts: { waiting: 0, reserved: 0 } });
    expect(escalations.listAvailable).toHaveBeenCalledWith({ role: ROLE.PRIORITIZING, type: ESCALATION_TYPE.DEMAND, limit: PAGE });
  });

  it("claims the demand's printers all or none, on one line, for the reservation window", async () => {
    const { ctx, escalations } = floor([demand('S-1001', 2)], { 'line-01': [idle(1), idle(2)] });
    await prioritizeDemand(LINES)(ctx);
    expect(escalations.claimByFacets).toHaveBeenCalledWith({
      query: { role: ROLE.PRINTER, subtypes: [PRINTER_STATE.IDLING], status: ESCALATION_STATUS.PENDING, facets: { line: 'line-01', model: 'P1S', filament: 'PLA', nozzle: '0.4' } },
      limit: 2,
      durationMinutes: RESERVATION_MINUTES,
      allOrNone: true,
    });
  });

  it('resolves the request with the line and the serial numbers it reserved', async () => {
    const { ctx, escalations } = floor([demand('S-1001', 2)], { 'line-01': [idle(1), idle(2)] });
    expect((await prioritizeDemand(LINES)(ctx)).counts).toEqual({ waiting: 1, reserved: 1 });
    expect(escalations.resolve).toHaveBeenCalledWith({ id: 'S-1001', resolverPayload: { line: 'line-01', printers: ['PRN-001', 'PRN-002'] } });
  });

  it('tries the next line when the first cannot fit the whole demand', async () => {
    const { ctx, escalations } = floor([demand('S-1001', 2)], { 'line-01': [idle(1)], 'line-02': [idle(4), idle(5)] });
    await prioritizeDemand(LINES)(ctx);
    expect(claimLines(escalations.claimByFacets.mock.calls)).toEqual(['line-01', 'line-02']);
    expect(escalations.resolve).toHaveBeenCalledWith({ id: 'S-1001', resolverPayload: { line: 'line-02', printers: ['PRN-004', 'PRN-005'] } });
  });

  it('keeps a unit on the line its sales order was given', async () => {
    const { ctx, escalations } = floor([demand('A-1042-1', 1, { line: 'line-02', reprint: true })], { 'line-01': [idle(1)] });
    expect((await prioritizeDemand(LINES)(ctx)).counts).toMatchObject({ reserved: 0 });
    expect(claimLines(escalations.claimByFacets.mock.calls)).toEqual(['line-02']);
    expect(escalations.resolve).not.toHaveBeenCalled();
  });

  it('hands the printers back when the request ended before it was resolved', async () => {
    const { ctx, escalations } = floor([demand('S-1001', 2)], { 'line-01': [idle(1), idle(2)] });
    escalations.resolve.mockResolvedValueOnce({ status: 409, error: 'already resolved' });
    expect((await prioritizeDemand(LINES)(ctx)).counts).toMatchObject({ reserved: 0 });
    expect(escalations.release.mock.calls).toEqual([[{ id: 'idle-1', quiet: true }], [{ id: 'idle-2', quiet: true }]]);
  });

  it('skips a demand that does not fit and serves the smaller one behind it', async () => {
    const big = demand('S-1001', 3, {}, '2026-01-01T00:00:01Z');
    const small = demand('S-1002', 1, {}, '2026-01-01T00:00:02Z');
    const { ctx, escalations } = floor([big, small], { 'line-01': [idle(1), idle(2)] });
    expect((await prioritizeDemand(LINES)(ctx)).counts).toEqual({ waiting: 2, reserved: 1 });
    expect(escalations.resolve).toHaveBeenCalledTimes(1);
    expect(escalations.resolve.mock.calls[0][0]).toMatchObject({ id: 'S-1002' });
  });

  it('serves a reprint before an older first print', async () => {
    const first = demand('S-1001', 1, {}, '2026-01-01T00:00:01Z');
    const reprint = demand('A-1042-1', 1, { line: 'line-01', reprint: true }, '2026-01-01T00:00:09Z');
    const { ctx, escalations } = floor([first, reprint], { 'line-01': [idle(1)] });
    await prioritizeDemand(LINES)(ctx);
    expect(escalations.resolve.mock.calls.map(([input]) => input.id)).toEqual(['A-1042-1', 'S-1001']);
  });

  it('throws on a refused claim', async () => {
    const { ctx, escalations } = floor([demand('S-1001', 1)]);
    escalations.claimByFacets.mockResolvedValueOnce({ status: 403, error: 'forbidden' });
    await expect(prioritizeDemand(LINES)(ctx)).rejects.toThrow('claim printers: forbidden');
  });

  it('stops serving once the pass is aborted', async () => {
    const { ctx, escalations, controller } = floor([demand('S-1001', 1)], { 'line-01': [idle(1)] });
    controller.abort();
    expect((await prioritizeDemand(LINES)(ctx)).counts).toEqual({ waiting: 1, reserved: 0 });
    expect(escalations.claimByFacets).not.toHaveBeenCalled();
  });
});
