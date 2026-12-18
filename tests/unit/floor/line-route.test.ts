import { describe, expect, it } from 'vitest';

import { LINE_STATIONS, SITE_ROUTE, firstStation, isStationOf, routeOf, stepAfter } from '../../../src/floor/line-route';
import { ORDER_STEP, PROCESS } from '../../../src/modules/constants';

const { PRINTING, COVERING, TRIMMING, PACKAGING } = ORDER_STEP;

describe('the line route', () => {
  it('runs covering, then trimming', () => {
    expect(LINE_STATIONS).toEqual([COVERING, TRIMMING]);
    expect(firstStation(SITE_ROUTE)).toBe(COVERING);
  });

  it('offers the reviewer print again, each station in order, and final inspection; the packer the same without final inspection', () => {
    expect(SITE_ROUTE.steps).toEqual([
      { value: PRINTING, label: 'Print it again' }, { value: COVERING, label: 'Covering' }, { value: TRIMMING, label: 'Trimming' },
      { value: PACKAGING, label: 'Final inspection' },
    ]);
    expect(SITE_ROUTE.returns.map((step) => step.value)).toEqual([PRINTING, COVERING, TRIMMING]);
  });

  it('hands each station on to the next, and the last to final inspection', () => {
    expect([COVERING, TRIMMING].map((step) => stepAfter(SITE_ROUTE, step))).toEqual([TRIMMING, PACKAGING]);
    expect(stepAfter(routeOf([PROCESS.TRIMMING]), TRIMMING)).toBe(PACKAGING);
  });

  it('knows only its own stations', () => {
    const short = routeOf([PROCESS.TRIMMING]);
    expect(isStationOf(short, TRIMMING)).toBe(true);
    expect(isStationOf(short, COVERING)).toBe(false);
    expect(isStationOf(SITE_ROUTE, PACKAGING)).toBe(false);
  });
});
