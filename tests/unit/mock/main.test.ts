import { describe, expect, it } from 'vitest';

import { floorFleets, nestSettings, oneMachine, parseCount, playsFloor } from '../../../mock/main';
import { FLEET } from '../../../src/modules/constants';

const fleets = floorFleets('site-9');

describe('parseCount', () => {
  it('reads an unset value as zero and a whole number as itself', () => {
    expect(parseCount('STATION_CAPACITY', undefined)).toBe(0);
    expect(parseCount('STATION_CAPACITY', '2')).toBe(2);
  });

  it('throws on a negative or fractional count', () => {
    expect(() => parseCount('STATION_CAPACITY', '-1')).toThrow('STATION_CAPACITY must be a whole number of 0 or more, got "-1"');
    expect(() => parseCount('STATION_CAPACITY', '1.5')).toThrow('got "1.5"');
  });
});

describe('playsFloor', () => {
  it('plays the tutorial floor, named or by default, and never a file floor', () => {
    expect(playsFloor({})).toBe(true);
    expect(playsFloor({ SITE_FLOOR: 'tutorial' })).toBe(true);
    expect(playsFloor({ SITE_FLOOR: 'file' })).toBe(false);
  });

  it('throws on a floor it does not know', () => {
    expect(() => playsFloor({ SITE_FLOOR: 'lab' })).toThrow('SITE_FLOOR must be one of tutorial, file, got "lab"');
  });
});

describe('nestSettings', () => {
  it("leaves the gantry's own nest when nothing is set, and a restart that remembers it", () => {
    expect(nestSettings({})).toEqual({ forgetOnRestart: false });
  });

  it('keeps a slot empty for the swap: blanks default to one less than the slots', () => {
    expect(nestSettings({ GANTRY_NEST_SLOTS: '4', GANTRY_RELEASE_IDLE_SECONDS: '5', GANTRY_FORGET_ON_RESTART: 'true' }))
      .toEqual({ slots: 4, blanksAfterRefill: 3, releaseIdleMs: 5000, forgetOnRestart: true });
    expect(nestSettings({ GANTRY_NEST_SLOTS: '6', GANTRY_NEST_BLANKS: '2' })).toMatchObject({ slots: 6, blanksAfterRefill: 2 });
  });

  it('refuses a nest with no room for the swap', () => {
    expect(() => nestSettings({ GANTRY_NEST_SLOTS: '1' })).toThrow('GANTRY_NEST_SLOTS must be 0');
    expect(() => nestSettings({ GANTRY_NEST_SLOTS: '3', GANTRY_NEST_BLANKS: '3' })).toThrow('GANTRY_NEST_BLANKS must leave a slot empty, got 3 of 3');
  });
});

describe('floorFleets', () => {
  it('groups the floor into one fleet per fleet id under the site', () => {
    expect(fleets.map((fleet) => [fleet.siteId, fleet.fleetId, fleet.machines.map((m) => m.machineId)])).toEqual([
      ['site-9', FLEET.PRINTER, ['p1s-01', 'p1s-02', 'p1s-03', 'p1s-04', 'p1s-05', 'p1s-06', 'p1s-07', 'p1s-08']],
      ['site-9', FLEET.GANTRY, ['gantry-01']],
      ['site-9', FLEET.COVERER, ['cover-01']],
      ['site-9', FLEET.TRIMMER, ['trim-01']],
    ]);
  });
});

describe('oneMachine', () => {
  it('plays one new printer cloned from the fleet\'s first printer', () => {
    const one = oneMachine(['node', 'main', '--machine', 'p1s-04', '--address', 'PRN-004'], fleets)!;
    expect(one.fleetId).toBe(FLEET.PRINTER);
    expect(one.machines).toEqual([expect.objectContaining({ machineId: 'p1s-04', address: 'PRN-004', process: 'print' })]);
  });

  it('drops the copied address when none is given', () => {
    const one = oneMachine(['node', 'main', '--machine', 'p1s-04'], fleets)!;
    expect(one.machines[0]).not.toHaveProperty('address');
  });

  it('plays nothing extra without --machine', () => {
    expect(oneMachine(['node', 'main'], fleets)).toBeNull();
  });

  it('throws when no fleet has a machine of that process', () => {
    expect(() => oneMachine(['node', 'main', '--machine', 'x-1', '--process', 'weld'], fleets)).toThrow('no fleet has a weld machine');
  });
});
