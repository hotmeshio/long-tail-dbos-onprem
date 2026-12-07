import { describe, expect, it } from 'vitest';

import { floorFleets, oneMachine, parseCount, parseOrders, parsePrinterAlarms, parseSeconds, spoolOf } from '../../../mock/main';
import { FLEET } from '../../../src/modules/constants';

const fleets = floorFleets('site-9');

describe('parseOrders', () => {
  it('reads nothing from an unset or empty value', () => {
    expect(parseOrders('STATION_FAILS', undefined)).toEqual({});
    expect(parseOrders('STATION_FAILS', '')).toEqual({});
  });

  it('gathers the orders of each machine, trimming spaces and blank entries', () => {
    expect(parseOrders('STATION_FAILS', ' inspect-01:A-1044 , ,edge-01:A-1045,inspect-01:A-1046')).toEqual({
      'inspect-01': ['A-1044', 'A-1046'], 'edge-01': ['A-1045'],
    });
  });

  it('throws on an entry with no order or no machine, naming its setting', () => {
    expect(() => parseOrders('STATION_PAUSES', 'edge-01')).toThrow('STATION_PAUSES entries read machine:order, got "edge-01"');
    expect(() => parseOrders('STATION_FAULTS', ':A-1042')).toThrow('got ":A-1042"');
  });
});

describe('parsePrinterAlarms', () => {
  it('reads nothing from an unset value', () => {
    expect(parsePrinterAlarms(undefined)).toEqual({});
  });

  it('reads one alarm per printer', () => {
    expect(parsePrinterAlarms('p1s-02:filament-out@40, p1s-03:0300-8008@75')).toEqual({
      'p1s-02': { code: 'filament-out', percent: 40 }, 'p1s-03': { code: '0300-8008', percent: 75 },
    });
  });

  it('throws on a code that is neither filament-out nor a printer error code', () => {
    expect(() => parsePrinterAlarms('p1s-02:nozzle-clog@40')).toThrow('a printer alarm is filament-out or a code such as 0300-8008, got "nozzle-clog"');
  });

  it('throws on an entry with no code, no percent, or a percent out of range', () => {
    for (const entry of ['p1s-02', 'p1s-02:filament-out', 'p1s-02:@40', 'p1s-02:filament-out@140', 'p1s-02:filament-out@soon']) {
      expect(() => parsePrinterAlarms(entry)).toThrow(`PRINTER_ALARMS entries read machine:code@percent, got "${entry}"`);
    }
  });
});

describe('parseCount', () => {
  it('reads an unset value as zero and a whole number as itself', () => {
    expect(parseCount('GANTRY_REFUSES', undefined)).toBe(0);
    expect(parseCount('GANTRY_REFUSES', '2')).toBe(2);
  });

  it('throws on a negative or fractional count', () => {
    expect(() => parseCount('GANTRY_REFUSES', '-1')).toThrow('GANTRY_REFUSES must be a whole number of 0 or more, got "-1"');
    expect(() => parseCount('GANTRY_REFUSES', '1.5')).toThrow('got "1.5"');
  });
});

describe('spoolOf', () => {
  it('starts each printer one print further into its spool', () => {
    expect([0, 1, 2, 3].map((index) => spoolOf(3, index).spoolLeft)).toEqual([3, 2, 1, 3]);
    expect(spoolOf(3, 1)).toEqual({ spoolPrints: 3, spoolLeft: 2 });
  });

  it('sets no spool for a count of zero', () => {
    expect(spoolOf(0, 2)).toEqual({});
  });
});

describe('floorFleets', () => {
  it('groups the floor into one fleet per fleet id under the site', () => {
    expect(fleets.map((fleet) => [fleet.siteId, fleet.fleetId, fleet.machines.map((m) => m.machineId)])).toEqual([
      ['site-9', FLEET.PRINTERS, ['p1s-01', 'p1s-02', 'p1s-03']],
      ['site-9', FLEET.GANTRY, ['gantry-01']],
      ['site-9', FLEET.STATIONS, ['edge-01', 'mount-01', 'inspect-01']],
    ]);
  });
});

describe('oneMachine', () => {
  it('plays one new printer cloned from the fleet\'s first printer', () => {
    const one = oneMachine(['node', 'main', '--machine', 'p1s-04', '--address', 'PRN-004'], fleets)!;
    expect(one.fleetId).toBe(FLEET.PRINTERS);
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

describe('parseSeconds', () => {
  it('reads an unset or empty value as the default, and any other as itself', () => {
    expect(parseSeconds('CONVEYOR_SECONDS', undefined, 6)).toBe(6);
    expect(parseSeconds('CONVEYOR_SECONDS', '', 6)).toBe(6);
    expect(parseSeconds('CONVEYOR_SECONDS', '0', 6)).toBe(0);
    expect(parseSeconds('CONVEYOR_SECONDS', '1.5', 6)).toBe(1.5);
  });

  it('throws on a negative or unreadable value', () => {
    expect(() => parseSeconds('CONVEYOR_SECONDS', '-1', 6)).toThrow('CONVEYOR_SECONDS must be 0 or more seconds, got "-1"');
    expect(() => parseSeconds('CONVEYOR_SECONDS', 'soon', 6)).toThrow('got "soon"');
  });
});
