import { describe, expect, it } from 'vitest';

import { AREAS, BASE_SETTINGS, FLAVOR, FLAVORS, flavorOf, trialSettings } from '../../../src/trials';

describe('flavors', () => {
  it('names each flavor once and describes it', () => {
    expect(FLAVORS.map((flavor) => flavor.name)).toEqual(Object.values(FLAVOR));
    for (const flavor of FLAVORS) {
      expect(flavor.label).toBeTruthy();
      expect(flavor.summary.length).toBeGreaterThan(20);
      for (const area of flavor.areas) expect(AREAS).toContain(area);
    }
  });

  it('starts from settings the trial checks', () => {
    for (const flavor of FLAVORS) {
      for (const key of Object.keys(flavor.defaults)) expect(BASE_SETTINGS).toHaveProperty(key);
      expect(() => trialSettings({ flavor: flavor.name })).not.toThrow();
    }
  });

  it('runs golden with no faults and opens every area for custom and chaos', () => {
    const golden = trialSettings({ flavor: FLAVOR.GOLDEN });
    expect([golden.printerRate, golden.gantryRate, golden.stationRate, golden.packagingRate]).toEqual([0, 0, 0, 0]);
    expect(flavorOf(FLAVOR.CUSTOM).areas).toEqual(AREAS);
    expect(flavorOf(FLAVOR.CHAOS).areas).toEqual(AREAS);
  });

  it('refuses a flavor it does not know', () => {
    expect(() => flavorOf('mystery')).toThrow('flavor must be one of');
  });
});
