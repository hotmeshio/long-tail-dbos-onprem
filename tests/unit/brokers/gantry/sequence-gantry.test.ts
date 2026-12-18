import { describe, expect, it } from 'vitest';

import type { BrokerRow } from '../../../../src/brokers/rows';
import { sequenceGantry } from '../../../../src/brokers/gantry/sequence-gantry';
import { ESCALATION_STATUS, GANTRY_HOLD_MINUTES, GANTRY_MOVE, GANTRY_STATE, ROLE, ROW_TYPE, STOP_KIND } from '../../../../src/modules/constants';
import { fakeBrokerContext, page, refusedRead } from '../../../helpers/fake-broker-context';

const PAGE = 50;

const gantry = (overrides: Partial<BrokerRow> = {}): BrokerRow => ({
  id: 'offer-gantry',
  signal_key: 'twin-gantry-01',
  metadata: { serialNumber: 'GAN-001', siteId: 'site-1', lineId: 'gantry', position: 1 },
  ...overrides,
});

const stop = (n: number, kind: string, metadata: Record<string, unknown> = {}): BrokerRow => ({
  id: `stop-${n}`,
  created_at: `2026-01-01T00:00:0${n}Z`,
  metadata: { serialNumber: `PRN-00${n}`, machineId: `p1s-0${n}`, position: n, kind, ...metadata },
});

const floor = (offers: BrokerRow[], harvests: BrokerRow[] = [], plates: BrokerRow[] = [], bound = true) =>
  fakeBrokerContext({ [ROLE.GANTRY]: page(offers), [ROLE.HARVESTING]: page(harvests), [ROLE.PLATING]: page(plates) }, bound);

describe('sequenceGantry', () => {
  it('reads the waiting gantry, then the open harvest and plate stops', async () => {
    const { ctx, escalations } = floor([gantry()]);
    await sequenceGantry(ctx);
    expect(escalations.searchByFacets).toHaveBeenCalledWith({
      role: ROLE.GANTRY, status: ESCALATION_STATUS.PENDING, subtypes: [GANTRY_STATE.WAITING], limit: 20,
    });
    expect(escalations.listAvailable).toHaveBeenCalledWith({ role: ROLE.HARVESTING, type: ROW_TYPE.NEED, limit: PAGE });
    expect(escalations.listAvailable).toHaveBeenCalledWith({ role: ROLE.PLATING, type: ROW_TYPE.NEED, limit: PAGE });
  });

  it('reads no stops while the gantry is busy', async () => {
    const { ctx, escalations } = floor([], [stop(2, STOP_KIND.HARVEST)]);
    expect(await sequenceGantry(ctx)).toEqual({ counts: { free: 0, sent: 0 } });
    expect(escalations.listAvailable).not.toHaveBeenCalled();
  });

  it('leaves a gantry whose row carries no signal key', async () => {
    const { ctx, escalations } = floor([gantry({ signal_key: null })], [stop(2, STOP_KIND.HARVEST)]);
    expect(await sequenceGantry(ctx)).toEqual({ counts: { free: 0, sent: 0 } });
    expect(escalations.bind).not.toHaveBeenCalled();
  });

  it('reports a free gantry with nowhere to go', async () => {
    const { ctx, escalations } = floor([gantry()]);
    expect(await sequenceGantry(ctx)).toEqual({ counts: { free: 1, stops: 0, sent: 0 } });
    expect(escalations.bind).not.toHaveBeenCalled();
  });

  it('binds the chosen stop: the need is held for the gantry, the gantry is handed the stop', async () => {
    const harvest = stop(3, STOP_KIND.HARVEST, { move: GANTRY_MOVE.UNLOAD, carrierId: 'PLT-9' });
    const { ctx, escalations } = floor([gantry()], [harvest]);
    expect(await sequenceGantry(ctx)).toEqual({ counts: { free: 1, stops: 1, sent: 1 } });
    expect(escalations.bind).toHaveBeenCalledWith({
      need: { id: 'stop-3', holdMinutes: GANTRY_HOLD_MINUTES, metadata: { gantry: 'GAN-001' } },
      offer: {
        signalKey: 'twin-gantry-01',
        payload: { needId: 'stop-3', serialNumber: 'PRN-003', machineId: 'p1s-03', position: 3, kind: STOP_KIND.HARVEST, move: GANTRY_MOVE.UNLOAD, carrierId: 'PLT-9', unitId: null, line: null, printJobId: null },
      },
      assignee: 'line-controller-site-1-gantry',
    });
  });

  it('names the order whose plate the gantry harvests', async () => {
    const { ctx, escalations } = floor([gantry()], [stop(3, STOP_KIND.HARVEST, { unitId: 'A-1042' })]);
    await sequenceGantry(ctx);
    expect(escalations.bind.mock.calls[0][0]).toMatchObject({ offer: { payload: { unitId: 'A-1042' } } });
  });

  it('sends a plate stop with the load its need asks for and no plate aboard', async () => {
    const { ctx, escalations } = floor([gantry()], [], [stop(2, STOP_KIND.PLATE, { move: GANTRY_MOVE.LOAD })]);
    await sequenceGantry(ctx);
    expect(escalations.bind.mock.calls[0][0]).toMatchObject({ offer: { payload: { kind: STOP_KIND.PLATE, move: GANTRY_MOVE.LOAD, carrierId: null } } });
  });

  it('hands on no action when the need names none', async () => {
    const { ctx, escalations } = floor([gantry()], [], [stop(2, STOP_KIND.PLATE)]);
    await sequenceGantry(ctx);
    expect(escalations.bind.mock.calls[0][0]).toMatchObject({ offer: { payload: { move: null } } });
  });

  it('serves a stop on the way to the one waiting longest, by the time its print completed', async () => {
    const far = stop(3, STOP_KIND.HARVEST, { completedAt: '2025-12-31T23:00:00Z' });
    const { ctx, escalations } = floor([gantry()], [far, stop(2, STOP_KIND.HARVEST)]);
    expect((await sequenceGantry(ctx)).counts).toEqual({ free: 1, stops: 2, sent: 1 });
    expect(escalations.bind.mock.calls[0][0]).toMatchObject({ need: { id: 'stop-2' } });
  });

  it('harvests a printed plate before it plates any empty printer, however near or long waiting', async () => {
    const plate = stop(1, STOP_KIND.PLATE, { completedAt: '2025-12-31T00:00:00Z' });
    const { ctx, escalations } = floor([gantry()], [stop(5, STOP_KIND.HARVEST)], [plate]);
    await sequenceGantry(ctx);
    expect(escalations.bind.mock.calls[0][0]).toMatchObject({ need: { id: 'stop-5' } });
  });

  it('plates the empty printers once no print waits', async () => {
    const { ctx, escalations } = floor([gantry()], [], [stop(4, STOP_KIND.PLATE), stop(2, STOP_KIND.PLATE)]);
    await sequenceGantry(ctx);
    expect(escalations.bind.mock.calls[0][0]).toMatchObject({ need: { id: 'stop-2' } });
  });

  it('sends nothing when the site refuses the bind', async () => {
    const { ctx } = floor([gantry()], [stop(2, STOP_KIND.HARVEST)], [], false);
    expect((await sequenceGantry(ctx)).counts).toEqual({ free: 1, stops: 1, sent: 0 });
  });

  it('stops before reading stops once the pass is aborted', async () => {
    const { ctx, escalations, controller } = floor([gantry()], [stop(2, STOP_KIND.HARVEST)]);
    controller.abort();
    expect(await sequenceGantry(ctx)).toEqual({ counts: { free: 0, sent: 0 } });
    expect(escalations.bind).not.toHaveBeenCalled();
  });

  it('throws when a read fails', async () => {
    const offers = fakeBrokerContext({ [ROLE.GANTRY]: refusedRead() });
    await expect(sequenceGantry(offers.ctx)).rejects.toThrow('read escalations: forbidden');
    const stops = fakeBrokerContext({ [ROLE.GANTRY]: page([gantry()]), [ROLE.PLATING]: { status: 500 } });
    await expect(sequenceGantry(stops.ctx)).rejects.toThrow('read escalations: 500');
    expect(stops.escalations.bind).not.toHaveBeenCalled();
  });

  it('sends each line\'s gantry to a printer on its own line, never across', async () => {
    const one = gantry({ id: 'g-1', signal_key: 'twin-gantry-01', metadata: { serialNumber: 'GAN-001', siteId: 'site-1', line: 'line-01', position: 1 } });
    const two = gantry({ id: 'g-2', signal_key: 'twin-gantry-02', metadata: { serialNumber: 'GAN-002', siteId: 'site-1', line: 'line-02', position: 1 } });
    const stops = [stop(2, STOP_KIND.HARVEST, { line: 'line-02' }), stop(3, STOP_KIND.HARVEST, { line: 'line-01' })];
    const { ctx, escalations } = floor([one, two], stops);
    expect(await sequenceGantry(ctx)).toEqual({ counts: { free: 2, stops: 2, sent: 2 } });
    const binds = escalations.bind.mock.calls.map(([input]: [Record<string, any>]) => [input.offer.signalKey, input.need.id]);
    expect(binds).toEqual([['twin-gantry-01', 'stop-3'], ['twin-gantry-02', 'stop-2']]);
  });

  it('leaves a printer on a line with no free gantry', async () => {
    const one = gantry({ metadata: { serialNumber: 'GAN-001', siteId: 'site-1', line: 'line-01', position: 1 } });
    const { ctx, escalations } = floor([one], [stop(2, STOP_KIND.HARVEST, { line: 'line-02' })]);
    expect(await sequenceGantry(ctx)).toEqual({ counts: { free: 1, stops: 1, sent: 0 } });
    expect(escalations.bind).not.toHaveBeenCalled();
  });
});
