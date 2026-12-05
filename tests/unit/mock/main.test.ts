import { resolve } from 'node:path';

import { Machines } from '@hotmeshio/long-tail';
import { describe, expect, it } from 'vitest';

import { fleetFiles, oneMachine, parseRejects } from '../../../mock/main';

const FLEETS_DIR = resolve(__dirname, '../../../fleets');
const fleets = ['printers', 'cell', 'finishing'].map((f) => Machines.loadFleet(`${FLEETS_DIR}/${f}.json`));

describe('parseRejects', () => {
  it('reads nothing from an unset or empty value', () => {
    expect(parseRejects(undefined)).toEqual({});
    expect(parseRejects('')).toEqual({});
  });

  it('reads one order per machine', () => {
    expect(parseRejects('inspect-01:A-1044,p1s-01:A-1045')).toEqual({ 'inspect-01': ['A-1044'], 'p1s-01': ['A-1045'] });
  });

  it('gathers several orders for one machine', () => {
    expect(parseRejects('mount-01:A-1042,mount-01:A-1043')).toEqual({ 'mount-01': ['A-1042', 'A-1043'] });
  });

  it('skips blank entries and trims spaces', () => {
    expect(parseRejects(' edge-01:A-1042 , ,')).toEqual({ 'edge-01': ['A-1042'] });
  });

  it('throws on an entry with no order', () => {
    expect(() => parseRejects('edge-01')).toThrow('STATION_REJECTS entries read machine:order, got "edge-01"');
  });

  it('throws on an entry with no machine', () => {
    expect(() => parseRejects(':A-1042')).toThrow('got ":A-1042"');
  });
});

describe('fleetFiles', () => {
  it('plays every fleet the site runs unless FLEET_FILES names some', () => {
    expect(fleetFiles(undefined)).toEqual(['fleets/printers.json', 'fleets/cell.json', 'fleets/finishing.json', 'fleets/lens-line.json']);
    expect(fleetFiles(' a.json, b.json ')).toEqual(['a.json', 'b.json']);
  });
});

describe('oneMachine', () => {
  it('plays one new printer cloned from the fleet\'s first printer', () => {
    const one = oneMachine(['node', 'main', '--machine', 'p1s-04', '--address', 'PRN-004'], fleets)!;
    expect(one.fleetId).toBe('print-1');
    expect(one.machines).toEqual([expect.objectContaining({ machineId: 'p1s-04', address: 'PRN-004', process: 'print' })]);
  });

  it('plays nothing extra without --machine', () => {
    expect(oneMachine(['node', 'main'], fleets)).toBeNull();
  });

  it('throws when no fleet has a machine of that process', () => {
    expect(() => oneMachine(['node', 'main', '--machine', 'x-1', '--process', 'weld'], fleets)).toThrow('no fleet has a weld machine');
  });
});
