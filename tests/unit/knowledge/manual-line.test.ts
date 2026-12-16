import { describe, expect, it } from 'vitest';

import { MANUAL_DOMAIN, MANUAL_LOOKUPS, MANUAL_ROUTE, PRINT_FAILS, checksAt, lookupId, manualRouteOf, reasonsAt } from '../../../src/knowledge';
import { ROLE } from '../../../src/modules/constants';
import { MANUAL_STATIONS, MANUAL_STEP } from '../../../src/modules/manual-line';

describe('manual line lookups', () => {
  it('declares the route, the harvest checklist, a checklist and reasons for every station, and the print failures', () => {
    expect(MANUAL_LOOKUPS.map(lookupId)).toEqual([
      `${MANUAL_DOMAIN}/route`,
      `${MANUAL_DOMAIN}/checks-harvesting`,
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

describe('manual line route', () => {
  it('meets gluing, trimming and quality inspecting in order', () => {
    expect(MANUAL_ROUTE.data.stations).toEqual([ROLE.GLUING, ROLE.TRIMMING, ROLE.QUALITY_INSPECTING]);
    expect(MANUAL_ROUTE.as).toBe('route');
  });

  it('lets each station send its set back to printing or any station before it', () => {
    const back = (station: string) => MANUAL_ROUTE.data.sendBack[station].map((step) => step.value);
    expect(back(ROLE.GLUING)).toEqual([MANUAL_STEP.PRINTING]);
    expect(back(ROLE.TRIMMING)).toEqual([MANUAL_STEP.PRINTING, ROLE.GLUING]);
    expect(back(ROLE.QUALITY_INSPECTING)).toEqual([MANUAL_STEP.PRINTING, ROLE.GLUING, ROLE.TRIMMING]);
  });

  it('lets manual reviewing send a set to printing or any station, each with a label', () => {
    expect(MANUAL_ROUTE.data.steps).toEqual([
      { value: MANUAL_STEP.PRINTING, label: 'Print again' },
      { value: ROLE.GLUING, label: 'Gluing' },
      { value: ROLE.TRIMMING, label: 'Trimming' },
      { value: ROLE.QUALITY_INSPECTING, label: 'Quality inspecting' },
    ]);
  });

  it('follows the stations it is given, in the order given', () => {
    const route = manualRouteOf([ROLE.GLUING, ROLE.QUALITY_INSPECTING]);
    expect(route.sendBack[ROLE.QUALITY_INSPECTING].map((step) => step.value)).toEqual([MANUAL_STEP.PRINTING, ROLE.GLUING]);
    expect(route.sendBack).not.toHaveProperty(ROLE.TRIMMING);
  });

  it('checks the harvest before the set leaves the printers', () => {
    expect(checksAt(ROLE.HARVESTING).data.items.map((item) => item.id)).toEqual(['all-off', 'label-matches', 'beds-clear']);
  });
});
