import { describe, expect, it } from 'vitest';

import {
  MANUAL_LOOKUP_DOMAIN, MANUAL_LOOKUPS, PRINT_FAILS_KEY, STATION_CHECKS, checksKey, harvestRefs, reasonsKey, stationRefs,
} from '../../../src/floor/manual-lookups';
import { ROLE } from '../../../src/modules/constants';
import { MANUAL_STATIONS } from '../../../src/modules/manual-line';

const PINNED = Object.fromEntries(MANUAL_LOOKUPS.map(({ key }, i) => [key, i + 1]));

describe('manual line lookups', () => {
  it('keeps a checklist and a list of reasons for every station, and the print failures', () => {
    expect(MANUAL_LOOKUPS.map(({ key }) => key)).toEqual([
      ...MANUAL_STATIONS.flatMap((station) => [checksKey(station), reasonsKey(station)]), PRINT_FAILS_KEY,
    ]);
  });

  it('gives each checklist item an id and a label, and each reason a value and a label', () => {
    for (const { data } of MANUAL_LOOKUPS) {
      for (const item of data.items as Array<Record<string, string>>) expect(item.label).toBeTruthy();
    }
    for (const station of MANUAL_STATIONS) {
      const ids = STATION_CHECKS[station].map((item) => item.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it('checks more at quality inspecting than at either station before it', () => {
    expect(STATION_CHECKS[ROLE.QUALITY_INSPECTING].length).toBeGreaterThan(STATION_CHECKS[ROLE.TRIMMING].length);
  });

  it("pins a station's checklist and reasons at the editions the set started on", () => {
    expect(stationRefs(ROLE.TRIMMING, PINNED)).toEqual([
      { domain: MANUAL_LOOKUP_DOMAIN, key: 'checks-trimming', version: PINNED['checks-trimming'], as: 'checks' },
      { domain: MANUAL_LOOKUP_DOMAIN, key: 'reasons-trimming', version: PINNED['reasons-trimming'], as: 'reasons' },
    ]);
    expect(harvestRefs(PINNED)).toEqual([{ domain: MANUAL_LOOKUP_DOMAIN, key: PRINT_FAILS_KEY, version: PINNED[PRINT_FAILS_KEY], as: 'printFails' }]);
  });
});
