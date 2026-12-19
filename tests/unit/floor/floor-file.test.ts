import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { floorOf, readFloorFile } from '../../../src/floor/floor-file';
import { FLEET } from '../../../src/modules/constants';

const GANTRY = { fleetId: FLEET.GANTRY, machineId: 'gantry-01', serialNumber: 'gantry-01', line: 'cell-0' };
const GLUER = { fleetId: FLEET.COVERER, machineId: 'gluer-01', serialNumber: 'gluer-01', recipe: 'REC-COVER-STD', line: 'cell-0' };
const printer = (n: number) => ({ fleetId: FLEET.PRINTER, machineId: `p1s-${String(n).padStart(3, '0')}`, serialNumber: `SIM-${n}`, position: n, line: 'cell-0' });

describe('readFloorFile', () => {
  it('reads the machines a file declares', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'floor-')), 'floor.json');
    writeFileSync(path, JSON.stringify({ machines: [GANTRY, GLUER, printer(1)] }));
    expect(readFloorFile(path, 'acme').map((machine) => machine.machineId)).toEqual(['gantry-01', 'gluer-01', 'p1s-001']);
  });

  it('names each machine named under {site} after the site that reads it', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'floor-')), 'floor.json');
    writeFileSync(path, JSON.stringify({ machines: [{ ...printer(1), machineId: '{site}-0-L-0-0', serialNumber: '{site}-0-L-0-0' }] }));
    expect(readFloorFile(path, 'acme')[0]).toMatchObject({ machineId: 'acme-0-L-0-0', serialNumber: 'acme-0-L-0-0' });
    expect(readFloorFile(path, 'beta')[0].machineId).toBe('beta-0-L-0-0');
  });

  it('throws on a file it cannot read as JSON, naming it', () => {
    expect(() => readFloorFile('/nowhere/floor.json', 'acme')).toThrow('SITE_FLOOR_FILE /nowhere/floor.json is not readable JSON');
  });
});

describe('floorOf', () => {
  it('throws with no machines', () => {
    expect(() => floorOf({}, 'floor.json')).toThrow('floor.json must hold a non-empty "machines" list');
    expect(() => floorOf({ machines: [] }, 'floor.json')).toThrow('floor.json must hold a non-empty "machines" list');
  });

  it('throws on a machine it could not provision, naming the entry', () => {
    expect(() => floorOf({ machines: [GANTRY, { ...GLUER, recipe: '' }] }, 'floor.json')).toThrow('floor.json machines[1]: station gluer-01 needs a recipe');
    expect(() => floorOf({ machines: [{ ...printer(1), position: 0 }] }, 'floor.json')).toThrow('floor.json machines[0]: printer p1s-001 needs a position of 1 or more');
  });

  it('throws on two machines with one id or one address', () => {
    expect(() => floorOf({ machines: [printer(1), { ...printer(2), machineId: 'p1s-001' }] }, 'floor.json')).toThrow('floor.json machines[1]: "p1s-001" is also machines[0]');
    expect(() => floorOf({ machines: [printer(1), { ...printer(2), serialNumber: 'SIM-1' }] }, 'floor.json')).toThrow('floor.json machines[1]: "SIM-1" is also machines[0]');
  });
});
