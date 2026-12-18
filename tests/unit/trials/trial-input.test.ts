import { describe, expect, it } from 'vitest';

import { ANY, CREW, FAST_PACE, PACE, PRINTER_FAULT, ROUTE, programOf, trialSettings } from '../../../src/trials';

const IDS = { trialId: 'T-1', salesOrderId: 'T-1', seed: 42, units: ['T-1-A-1', 'T-1-A-2'] };

describe('trialSettings', () => {
  it('starts from the base settings and the flavor', () => {
    expect(trialSettings({ flavor: 'golden' })).toMatchObject({ units: 3, pace: PACE.FAST, crew: CREW.AUTO, faultAttempts: 1, printerRate: 0, packagingRate: 0 });
    expect(trialSettings({ flavor: 'reprint' })).toMatchObject({ printerRate: 100, printerKind: PRINTER_FAULT.FAILED });
    expect(trialSettings({ flavor: 'station-return' })).toMatchObject({ stationRate: 100, stationKind: 'quality-fail', stationAt: 'trimming', stationRoute: ROUTE.BACK_ONE });
  });

  it("puts the caller's settings on top, and drops empty values and unknown keys", () => {
    const settings = trialSettings({ flavor: 'custom', printerRate: 50, packagingRate: 25, stationKind: '', printerNotes: '| table |' } as never);
    expect(settings).toMatchObject({ printerRate: 50, packagingRate: 25, stationKind: ANY });
    expect(settings).not.toHaveProperty('printerNotes');
  });

  it('refuses an unknown flavor, kind, route or crew', () => {
    expect(() => trialSettings({ flavor: 'gold' })).toThrow('flavor must be one of golden,');
    expect(() => trialSettings({ flavor: 'custom', printerKind: 'spaghetti' })).toThrow('printerKind must be one of any, print-paused');
    expect(() => trialSettings({ flavor: 'custom', stationRoute: 'sideways' as never })).toThrow('stationRoute must be one of');
    expect(() => trialSettings({ flavor: 'custom', crew: 'robots' as never })).toThrow('crew must be one of auto, people');
  });

  it('refuses counts out of range', () => {
    expect(() => trialSettings({ flavor: 'golden', units: 9 })).toThrow('units must be a whole number from 1 to 8, got "9"');
    expect(() => trialSettings({ flavor: 'custom', printerRate: 101 })).toThrow('printerRate must be a whole number from 0 to 100');
    expect(() => trialSettings({ flavor: 'golden', faultAttempts: 0 })).toThrow('faultAttempts must be a whole number from 1 to 3');
    expect(() => trialSettings({ flavor: 'golden', seed: -1 })).toThrow('seed must be a whole number');
  });
});

describe('programOf', () => {
  it('writes the program the machines and the crew read', () => {
    const program = programOf(trialSettings({ flavor: 'custom', printerRate: 50, packagingRate: 25 }), IDS);
    expect(program).toEqual({
      ...IDS, line: 'line-01', flavor: 'custom', faultAttempts: 1, crew: CREW.AUTO, pace: FAST_PACE,
      printer: { rate: 50, kind: ANY, onPause: 'resume' },
      gantry: { rate: 0, kind: ANY },
      station: { rate: 0, kind: ANY, at: ANY, route: ROUTE.BACK_ONE },
      packaging: { rate: 25, kind: ANY },
      manual: { rate: 0, kind: ANY },
    });
  });

  it('leaves the pace to the floor when asked', () => {
    expect(programOf(trialSettings({ flavor: 'golden', pace: PACE.FLOOR }), IDS)).not.toHaveProperty('pace');
  });

  it("starts the manual add-ons flavor on the manual line with its add-ons, and refuses one the catalog does not declare", () => {
    expect(trialSettings({ flavor: 'manual-addons' })).toMatchObject({ line: 'line-02', addons: ['temple-engraving', 'textured-finish'] });
    expect(trialSettings({ flavor: 'golden' }).addons).toEqual([]);
    expect(() => trialSettings({ flavor: 'manual-golden', addons: ['gold-tips'] })).toThrow('addons must be one of temple-engraving,');
  });
});
