import { describe, expect, it } from 'vitest';

import { LINE } from '../../../src/modules/manual-line';
import { AREAS, AUTOMATED_AREAS, BASE_SETTINGS, FLAVOR, FLAVORS, MANUAL_FAULT, flavorOf, trialSettings } from '../../../src/trials';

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

  it('runs golden with no faults, opens every area for custom, and the automated areas for chaos', () => {
    const golden = trialSettings({ flavor: FLAVOR.GOLDEN });
    expect([golden.printerRate, golden.gantryRate, golden.stationRate, golden.packagingRate, golden.manualRate]).toEqual([0, 0, 0, 0, 0]);
    expect(golden.line).toBe(LINE.AUTOMATED);
    expect(flavorOf(FLAVOR.CUSTOM).areas).toEqual(AREAS);
    expect(flavorOf(FLAVOR.CHAOS).areas).toEqual(AUTOMATED_AREAS);
  });

  it('runs the manual flavors on the manual line, each with its one fault', () => {
    const golden = trialSettings({ flavor: FLAVOR.MANUAL_GOLDEN });
    const reprint = trialSettings({ flavor: FLAVOR.MANUAL_REPRINT });
    const sendBack = trialSettings({ flavor: FLAVOR.MANUAL_SEND_BACK });
    expect([golden.line, reprint.line, sendBack.line]).toEqual([LINE.MANUAL, LINE.MANUAL, LINE.MANUAL]);
    expect(golden.manualRate).toBe(0);
    expect([reprint.manualRate, reprint.manualKind]).toEqual([100, MANUAL_FAULT.FRAME_FAILED]);
    expect([sendBack.manualRate, sendBack.manualKind]).toEqual([100, MANUAL_FAULT.SENT_BACK]);
  });

  it('runs any flavor on the line a caller names, and refuses a line the site does not have', () => {
    expect(trialSettings({ flavor: FLAVOR.PRINTERS, line: LINE.MANUAL }).line).toBe(LINE.MANUAL);
    expect(() => trialSettings({ flavor: FLAVOR.GOLDEN, line: 'line-09' })).toThrow('line must be one of line-01, line-02');
  });

  it('refuses a flavor it does not know', () => {
    expect(() => flavorOf('mystery')).toThrow('flavor must be one of');
  });
});
