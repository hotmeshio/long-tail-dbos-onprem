import { describe, expect, it } from 'vitest';

import { MANUAL_DOMAIN, MANUAL_LOOKUPS, PRINT_FAILS, checksAt, lookupId, reasonsAt } from '../../../src/knowledge';
import { ROLE } from '../../../src/modules/constants';
import { MANUAL_STATIONS } from '../../../src/modules/manual-line';

describe('manual line lookups', () => {
  it('declares a checklist and a list of reasons for every station, and the print failures', () => {
    expect(MANUAL_LOOKUPS.map(lookupId)).toEqual([
      ...MANUAL_STATIONS.flatMap((station) => [`${MANUAL_DOMAIN}/checks-${station}`, `${MANUAL_DOMAIN}/reasons-${station}`]),
      `${MANUAL_DOMAIN}/print-fails`,
    ]);
  });

  it('reads every checklist as `checks` and every list of reasons as `reasons`', () => {
    expect(MANUAL_STATIONS.map((station) => checksAt(station).as)).toEqual(['checks', 'checks', 'checks']);
    expect(MANUAL_STATIONS.map((station) => reasonsAt(station).as)).toEqual(['reasons', 'reasons', 'reasons']);
    expect(PRINT_FAILS.as).toBe('printFails');
  });

  it('gives each checklist item a unique id and each reason a label', () => {
    for (const station of MANUAL_STATIONS) {
      const ids = checksAt(station).data.items.map((item) => item.id);
      expect(new Set(ids).size).toBe(ids.length);
      expect(reasonsAt(station).data.items.every((item) => item.value && item.label)).toBe(true);
    }
  });

  it('checks more at quality inspecting than at either station before it', () => {
    expect(checksAt(ROLE.QUALITY_INSPECTING).data.items.length).toBeGreaterThan(checksAt(ROLE.TRIMMING).data.items.length);
  });
});
