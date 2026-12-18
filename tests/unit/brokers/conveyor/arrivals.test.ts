import { describe, expect, it } from 'vitest';

import { arrivals } from '../../../../src/brokers/conveyor';
import type { BrokerRow } from '../../../../src/brokers/rows';
import { ROLE } from '../../../../src/modules/constants';

const NOW = Date.parse('2026-12-10T12:00:30Z');
const MIN_AGE_MS = 30_000;

const need = (id: string, createdAt: string, metadata: Record<string, unknown> = { carrierId: `PL-${id}`, unitId: `A-1-${id}` }, role: string = ROLE.COVERING): BrokerRow =>
  ({ id, role, created_at: createdAt, metadata });

describe('arrivals', () => {
  it('delivers each need that has ridden at least the minimum age, with its plate and unit', () => {
    const rows = [need('1', '2026-12-10T12:00:00Z'), need('2', '2026-12-10T11:59:00Z', undefined, ROLE.TRIMMING)];
    expect(arrivals(rows, NOW, MIN_AGE_MS)).toEqual([
      { process: ROLE.COVERING, carrierId: 'PL-1', needId: '1', unitId: 'A-1-1' },
      { process: ROLE.TRIMMING, carrierId: 'PL-2', needId: '2', unitId: 'A-1-2' },
    ]);
  });

  it("tells the station which print of the unit the plate carries", () => {
    const row = need('1', '2026-12-10T12:00:00Z', { carrierId: 'PL-1', unitId: 'A-1-1', attempt: 2 });
    expect(arrivals([row], NOW, MIN_AGE_MS)).toEqual([{ process: ROLE.COVERING, carrierId: 'PL-1', needId: '1', unitId: 'A-1-1', attempt: 2 }]);
  });

  it('holds a need younger than the minimum age', () => {
    expect(arrivals([need('1', '2026-12-10T12:00:01Z')], NOW, MIN_AGE_MS)).toEqual([]);
    expect(arrivals([need('1', '2026-12-10T12:00:01Z')], NOW, 0)).toHaveLength(1);
  });

  it('skips a need that names no plate, no role or no creation time', () => {
    const rows = [
      need('1', '2026-12-10T12:00:00Z', { unitId: 'A-1-1' }),
      { id: '2', created_at: '2026-12-10T12:00:00Z', metadata: { carrierId: 'PL-2' } },
      need('3', ''),
    ];
    expect(arrivals(rows, NOW, MIN_AGE_MS)).toEqual([]);
  });

  it('leaves the unit out when the need names none', () => {
    expect(arrivals([need('1', '2026-12-10T12:00:00Z', { carrierId: 'PL-1' })], NOW, MIN_AGE_MS)).toEqual([
      { process: ROLE.COVERING, carrierId: 'PL-1', needId: '1' },
    ]);
  });
});
