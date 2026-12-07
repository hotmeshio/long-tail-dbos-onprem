import { describe, expect, it } from 'vitest';

import { matchPrinting } from '../../../../src/brokers/printing/match-printing';
import type { BrokerRow } from '../../../../src/brokers/rows';
import { ESCALATION_STATUS, PRINTER_STATE, PRINT_CLAIM_MINUTES, ROLE, ROW_TYPE } from '../../../../src/modules/constants';
import { fakeBrokerContext, page, refusedRead } from '../../../helpers/fake-broker-context';

const PAGE = 50;
const FITS = { printerModel: 'P1S', filament: 'PLA' };

const need = (n: number, metadata: Record<string, unknown> = {}): BrokerRow => ({
  id: `need-${n}`,
  priority: 3,
  created_at: `2026-01-01T00:00:0${n}Z`,
  metadata: { orderId: `A-${n}`, attempt: 1, gcodeUrl: `http://assets.invalid/${n}.3mf`, sha256: `sha-${n}`, ...FITS, ...metadata },
});

const printer = (n: number, overrides: Partial<BrokerRow> = {}): BrokerRow => ({
  id: `offer-${n}`,
  signal_key: `twin-p1s-0${n}`,
  created_at: `2026-01-01T00:00:0${n}Z`,
  metadata: { siteId: 'site-1', fleetId: 'printers', serialNumber: `PRN-00${n}`, ...FITS },
  ...overrides,
});

const floor = (needs: BrokerRow[], printers: BrokerRow[], bound?: boolean | ((needId: string) => boolean)) =>
  fakeBrokerContext({ [ROLE.PRINTING]: page(needs), [ROLE.PRINTERS]: page(printers) }, bound);

describe('matchPrinting', () => {
  it('reads the open print needs and the idle printers', async () => {
    const { ctx, escalations } = floor([], []);
    await matchPrinting(ctx);
    expect(escalations.listAvailable).toHaveBeenCalledWith({ role: ROLE.PRINTING, type: ROW_TYPE.NEED, limit: PAGE });
    expect(escalations.searchByFacets).toHaveBeenCalledWith({
      role: ROLE.PRINTERS, status: ESCALATION_STATUS.PENDING, subtypes: [PRINTER_STATE.IDLING], limit: PAGE,
    });
  });

  it('binds each matched pair: the need is held for the printer, the printer is handed the job', async () => {
    const { ctx, escalations } = floor([need(1), need(2)], [printer(1), printer(2)]);
    const pass = await matchPrinting(ctx);
    expect(escalations.bind).toHaveBeenCalledTimes(2);
    expect(escalations.bind).toHaveBeenNthCalledWith(1, {
      need: { id: 'need-1', holdMinutes: PRINT_CLAIM_MINUTES, metadata: { serialNumber: 'PRN-001' } },
      offer: {
        signalKey: 'twin-p1s-01',
        payload: { needId: 'need-1', orderId: 'A-1', gcodeUrl: 'http://assets.invalid/1.3mf', sha256: 'sha-1', attempt: 1 },
      },
      assignee: 'line-controller-site-1-printers',
    });
    expect(pass).toEqual({ again: false, counts: { waiting: 2, idle: 2, matched: 2 } });
  });

  it('binds nothing when no printer fits', async () => {
    const { ctx, escalations } = floor([need(1, { filament: 'PETG' })], [printer(1)]);
    expect(await matchPrinting(ctx)).toEqual({ again: false, counts: { waiting: 1, idle: 1, matched: 0 } });
    expect(escalations.bind).not.toHaveBeenCalled();
  });

  it('counts only the binds the site accepted', async () => {
    const { ctx } = floor([need(1), need(2)], [printer(1), printer(2)], (needId) => needId === 'need-2');
    expect((await matchPrinting(ctx)).counts).toEqual({ waiting: 2, idle: 2, matched: 1 });
  });

  it('leaves out a printer whose row carries no signal key, and reads the key from its facets', async () => {
    const keyless = printer(1, { signal_key: null });
    const faceted = printer(2, { signal_key: undefined, metadata: { ...printer(2).metadata, signalKey: 'twin-from-facet' } });
    const { ctx, escalations } = floor([need(1)], [keyless, faceted]);
    expect((await matchPrinting(ctx)).counts).toEqual({ waiting: 1, idle: 1, matched: 1 });
    expect(escalations.bind.mock.calls[0][0]).toMatchObject({ offer: { signalKey: 'twin-from-facet' } });
  });

  it('reads the priority of a need from its row, then its facets, then the default', async () => {
    const urgent = { ...need(2), priority: 1 };
    const faceted = { ...need(3, { priority: 2 }), priority: undefined };
    const { ctx, escalations } = floor([need(1), faceted, urgent], [printer(1), printer(2), printer(3)]);
    await matchPrinting(ctx);
    expect(escalations.bind.mock.calls.map(([input]) => input.need.id)).toEqual(['need-2', 'need-3', 'need-1']);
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
    const needs = fakeBrokerContext({ [ROLE.PRINTING]: refusedRead(), [ROLE.PRINTERS]: page([printer(1)]) });
    await expect(matchPrinting(needs.ctx)).rejects.toThrow('read escalations: forbidden');
    const offers = fakeBrokerContext({ [ROLE.PRINTING]: page([need(1)]), [ROLE.PRINTERS]: { status: 500 } });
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
