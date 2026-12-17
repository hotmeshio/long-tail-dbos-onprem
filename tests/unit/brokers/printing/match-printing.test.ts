import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { isLapsed, matchPrinting, needOf } from '../../../../src/brokers/printing/match-printing';
import type { BrokerRow } from '../../../../src/brokers/rows';
import { ESCALATION_STATUS, OUTCOME, PRINTER_STATE, PRINT_CLAIM_MINUTES, RESERVATION_MINUTES, ROLE, ROW_TYPE } from '../../../../src/modules/constants';
import { fakeBrokerContext, page, refusedRead } from '../../../helpers/fake-broker-context';

const PAGE = 50;
const NOW = Date.parse('2026-01-01T12:00:00Z');
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

const need = (n: number, metadata: Record<string, unknown> = {}, created = minutesAgo(1)): BrokerRow => ({
  id: `need-${n}`,
  created_at: created,
  metadata: {
    unitId: `A-1042-${n}`, orderId: 'A-1042', serialNumber: `PRN-00${n}`, attempt: 1,
    gcodeUrl: `http://assets.invalid/${n}.3mf`, sha256: `sha-${n}`, ...metadata,
  },
});

const printer = (n: number, overrides: Partial<BrokerRow> = {}): BrokerRow => ({
  id: `offer-${n}`,
  signal_key: `twin-p1s-0${n}`,
  metadata: { siteId: 'site-1', fleetId: 'printer', serialNumber: `PRN-00${n}` },
  ...overrides,
});

const floor = (needs: BrokerRow[], printers: BrokerRow[], bound?: boolean | ((needId: string) => boolean)) =>
  fakeBrokerContext({ [ROLE.PRINTING]: page(needs), [ROLE.PRINTER]: page(printers) }, bound);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe('matchPrinting', () => {
  it('reads the open print needs, then the idle rows of the printers they name', async () => {
    const { ctx, escalations } = floor([need(1), need(2)], []);
    await matchPrinting(ctx);
    expect(escalations.listAvailable).toHaveBeenCalledWith({ role: ROLE.PRINTING, type: ROW_TYPE.NEED, limit: PAGE });
    expect(escalations.searchByFacets).toHaveBeenCalledWith({
      role: ROLE.PRINTER,
      status: ESCALATION_STATUS.PENDING,
      subtypes: [PRINTER_STATE.IDLING],
      anyOf: [{ serialNumber: 'PRN-001' }, { serialNumber: 'PRN-002' }],
      limit: PAGE,
    });
  });

  it('reads no printers when no need names one', async () => {
    const { ctx, escalations } = floor([need(1, { serialNumber: undefined })], [printer(1)]);
    expect((await matchPrinting(ctx)).counts).toEqual({ waiting: 0, matched: 0, lapsed: 0 });
    expect(escalations.searchByFacets).not.toHaveBeenCalled();
  });

  it('binds each need to the printer reserved for it, as the fleet of that printer', async () => {
    const { ctx, escalations } = floor([need(1), need(2)], [printer(2), printer(1)]);
    expect(await matchPrinting(ctx)).toEqual({ again: false, counts: { waiting: 2, matched: 2, lapsed: 0 } });
    expect(escalations.bind).toHaveBeenNthCalledWith(1, {
      need: { id: 'need-1', holdMinutes: PRINT_CLAIM_MINUTES },
      offer: {
        signalKey: 'twin-p1s-01',
        payload: { needId: 'need-1', unitId: 'A-1042-1', orderId: 'A-1042', gcodeUrl: 'http://assets.invalid/1.3mf', sha256: 'sha-1', attempt: 1 },
      },
      assignee: 'line-controller-site-1-printer',
    });
    expect(escalations.bind.mock.calls[1][0]).toMatchObject({ need: { id: 'need-2' }, offer: { signalKey: 'twin-p1s-02' } });
  });

  it('reads the signal key from the printer facets when the row has none', async () => {
    const faceted = printer(1, { signal_key: null, metadata: { ...printer(1).metadata, signalKey: 'twin-from-facet' } });
    const { ctx, escalations } = floor([need(1)], [faceted]);
    await matchPrinting(ctx);
    expect(escalations.bind.mock.calls[0][0]).toMatchObject({ offer: { signalKey: 'twin-from-facet' } });
  });

  it('counts only the binds the site accepted', async () => {
    const { ctx } = floor([need(1), need(2)], [printer(1), printer(2)], (needId) => needId === 'need-2');
    expect((await matchPrinting(ctx)).counts).toEqual({ waiting: 2, matched: 1, lapsed: 0 });
  });

  it('leaves a young need whose printer is not idle yet', async () => {
    const { ctx, escalations } = floor([need(1)], []);
    expect((await matchPrinting(ctx)).counts).toEqual({ waiting: 1, matched: 0, lapsed: 0 });
    expect(escalations.bind).not.toHaveBeenCalled();
    expect(escalations.resolve).not.toHaveBeenCalled();
  });

  it('sends a need back to prioritizing when its printer stayed busy past the reservation window', async () => {
    const { ctx, escalations } = floor([need(1, {}, minutesAgo(RESERVATION_MINUTES + 1))], []);
    expect((await matchPrinting(ctx)).counts).toEqual({ waiting: 1, matched: 0, lapsed: 1 });
    expect(escalations.resolve).toHaveBeenCalledWith({ id: 'need-1', resolverPayload: { outcome: OUTCOME.UNRESERVED, code: 'PRN-001 was not free' } });
  });

  it('counts a lapse only when the need was still open', async () => {
    const { ctx, escalations } = floor([need(1, {}, minutesAgo(RESERVATION_MINUTES + 1))], []);
    escalations.resolve.mockResolvedValueOnce({ status: 409, error: 'already resolved' });
    expect((await matchPrinting(ctx)).counts).toMatchObject({ lapsed: 0 });
  });

  it('stops binding once the pass is aborted', async () => {
    const { ctx, escalations, controller } = floor([need(1), need(2)], [printer(1), printer(2)]);
    escalations.bind.mockImplementationOnce(async () => {
      controller.abort();
      return { status: 200, data: { bound: true } };
    });
    expect((await matchPrinting(ctx)).counts).toMatchObject({ matched: 1 });
    expect(escalations.bind).toHaveBeenCalledTimes(1);
  });

  it('throws when a read fails', async () => {
    const needs = fakeBrokerContext({ [ROLE.PRINTING]: refusedRead(), [ROLE.PRINTER]: page([printer(1)]) });
    await expect(matchPrinting(needs.ctx)).rejects.toThrow('read escalations: forbidden');
    const offers = fakeBrokerContext({ [ROLE.PRINTING]: page([need(1)]), [ROLE.PRINTER]: { status: 500 } });
    await expect(matchPrinting(offers.ctx)).rejects.toThrow('read escalations: 500');
    expect(offers.escalations.bind).not.toHaveBeenCalled();
  });

  it('asks for another pass after a full page of needs that matched', async () => {
    const full = Array.from({ length: PAGE }, (_, n) => need(n));
    expect((await matchPrinting(floor(full, [printer(1)]).ctx)).again).toBe(true);
    expect((await matchPrinting(floor(full, []).ctx)).again).toBe(false);
    expect((await matchPrinting(floor(full.slice(1), [printer(1)]).ctx)).again).toBe(false);
  });
});

describe('needOf', () => {
  it('reads the unit, order, printer and file from the row, with attempt 1 by default', () => {
    expect(needOf({ id: 'n', created_at: 'then', metadata: { unitId: 'U', orderId: 'O', serialNumber: 'S', gcodeUrl: 'g', sha256: 'h' } })).toEqual({
      id: 'n', unitId: 'U', orderId: 'O', serialNumber: 'S', attempt: 1, createdAt: 'then', gcodeUrl: 'g', sha256: 'h',
    });
  });

  it("reads the unit's sales order when the row names one, for a manual frame's harvest row", () => {
    expect(needOf({ id: 'n', metadata: { unitId: 'U', salesOrderId: 'S-1002' } }).salesOrderId).toBe('S-1002');
    expect(needOf({ id: 'n', metadata: { unitId: 'U' } })).not.toHaveProperty('salesOrderId');
  });
});

describe('isLapsed', () => {
  it('is true only past the reservation window', () => {
    const at = (minutes: number) => needOf(need(1, {}, minutesAgo(minutes)));
    expect(isLapsed(at(RESERVATION_MINUTES - 1), NOW)).toBe(false);
    expect(isLapsed(at(RESERVATION_MINUTES), NOW)).toBe(false);
    expect(isLapsed(at(RESERVATION_MINUTES + 1), NOW)).toBe(true);
  });
});
