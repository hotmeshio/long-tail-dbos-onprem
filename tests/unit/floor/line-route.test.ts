import { describe, expect, it } from 'vitest';

import { LINE_ROUTE, LINE_STATIONS, SITE_ROUTE, firstStation, isStationOf, routeOf, routeRef, stepAfter } from '../../../src/floor/line-route';
import { ORDER_STEP, PROCESS } from '../../../src/modules/constants';

const { PRINTING, MOUNTING, EDGING, INSPECTING, PACKAGING } = ORDER_STEP;

describe('the line route', () => {
  it('runs mounting, then edging, then inspecting', () => {
    expect(LINE_STATIONS).toEqual([MOUNTING, EDGING, INSPECTING]);
    expect(firstStation(SITE_ROUTE)).toBe(MOUNTING);
  });

  it('offers the reviewer print again, each station in order, and final inspection; the packer the same without final inspection', () => {
    expect(SITE_ROUTE.steps).toEqual([
      { value: PRINTING, label: 'Print it again' }, { value: MOUNTING, label: 'Mounting' }, { value: EDGING, label: 'Edging' },
      { value: INSPECTING, label: 'Inspecting' }, { value: PACKAGING, label: 'Final inspection' },
    ]);
    expect(SITE_ROUTE.returns.map((step) => step.value)).toEqual([PRINTING, MOUNTING, EDGING, INSPECTING]);
  });

  it('hands each station on to the next, and the last to final inspection', () => {
    expect([MOUNTING, EDGING, INSPECTING].map((step) => stepAfter(SITE_ROUTE, step))).toEqual([EDGING, INSPECTING, PACKAGING]);
    expect(stepAfter(routeOf([PROCESS.EDGING]), EDGING)).toBe(PACKAGING);
  });

  it('knows only its own stations', () => {
    const short = routeOf([PROCESS.EDGING, PROCESS.INSPECTING]);
    expect(isStationOf(short, EDGING)).toBe(true);
    expect(isStationOf(short, MOUNTING)).toBe(false);
    expect(isStationOf(SITE_ROUTE, PACKAGING)).toBe(false);
  });

  it('names the pinned edition as a lookup ref read as `route`', () => {
    expect(routeRef({ ...SITE_ROUTE, version: 4 })).toEqual({ domain: LINE_ROUTE.domain, key: LINE_ROUTE.key, version: 4, as: 'route' });
  });
});
