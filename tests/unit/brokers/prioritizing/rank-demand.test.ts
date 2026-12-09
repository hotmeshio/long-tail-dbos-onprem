import { describe, expect, it } from 'vitest';

import { demandOf, linesFor, rankDemand, type DemandRow } from '../../../../src/brokers/prioritizing/rank-demand';
import type { BrokerRow } from '../../../../src/brokers/rows';

const PROFILE = { printerModel: 'P1S', filament: 'PLA', nozzle: '0.4' };

const demand = (id: string, overrides: Partial<DemandRow> = {}): DemandRow => ({
  id, ownerId: id, printers: 1, profile: PROFILE, reprint: false, priority: 3, createdAt: '2026-01-01T00:00:00Z', ...overrides,
});

describe('demandOf', () => {
  it('reads the owner, printer count, profile, line and reprint from the row', () => {
    const row: BrokerRow = {
      id: 'd-1', priority: 2, created_at: '2026-01-01T00:00:05Z',
      metadata: { ownerId: 'A-1042-1', printers: 1, ...PROFILE, lineId: 'line-02', reprint: true },
    };
    expect(demandOf(row)).toEqual({
      id: 'd-1', ownerId: 'A-1042-1', printers: 1, profile: PROFILE, lineId: 'line-02', reprint: true, priority: 2, createdAt: '2026-01-01T00:00:05Z',
    });
  });

  it('defaults a bare row to one printer, no line, a first print at priority 3', () => {
    const read = demandOf({ id: 'd-2', metadata: null });
    expect(read).toMatchObject({ ownerId: '', printers: 1, reprint: false, priority: 3, createdAt: '' });
    expect(read).not.toHaveProperty('lineId');
  });

  it('counts at least one printer and reads reprint only when it is true', () => {
    expect(demandOf({ id: 'd-3', metadata: { printers: 0, reprint: 'yes' } })).toMatchObject({ printers: 1, reprint: false });
  });
});

describe('rankDemand', () => {
  it('serves reprints first, then the higher priority, then the oldest', () => {
    const ranked = rankDemand([
      demand('late', { createdAt: '2026-01-01T00:00:09Z' }),
      demand('early', { createdAt: '2026-01-01T00:00:01Z' }),
      demand('urgent', { priority: 1, createdAt: '2026-01-01T00:00:09Z' }),
      demand('reprint', { reprint: true, priority: 3, createdAt: '2026-01-01T00:00:09Z' }),
    ]);
    expect(ranked.map((d) => d.id)).toEqual(['reprint', 'urgent', 'early', 'late']);
  });

  it('leaves the list it is given in place', () => {
    const list = [demand('b', { priority: 4 }), demand('a')];
    rankDemand(list);
    expect(list.map((d) => d.id)).toEqual(['b', 'a']);
  });
});

describe('linesFor', () => {
  const LINES = ['line-01', 'line-02'];

  it('offers every line the site runs to a demand with no line yet', () => {
    expect(linesFor(demand('S-1001'), LINES)).toEqual(LINES);
  });

  it('keeps a demand with a line on that line', () => {
    expect(linesFor(demand('A-1042-1', { lineId: 'line-02' }), LINES)).toEqual(['line-02']);
  });
});
