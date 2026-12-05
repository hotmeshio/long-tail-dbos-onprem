import { resolve } from 'node:path';

import { Machines, type MachineDef } from '@hotmeshio/long-tail';
import { describe, expect, it } from 'vitest';

import { gantryCodec, loadCell, loadFinishing, loadLensLine, loadPrinters, siteFleets, stationRecipe } from '../../../src/config/fleets';
import { loadConfig } from '../../../src/modules/config';
import { GANTRY_OP, ROLE } from '../../../src/modules/constants';

const FLEETS_DIR = resolve(__dirname, '../../../fleets');
const configOf = (env: NodeJS.ProcessEnv = {}) => loadConfig({
  ...process.env, PRINTERS_FILE: `${FLEETS_DIR}/printers.json`, LENS_LINE_FILE: `${FLEETS_DIR}/lens-line.json`,
  CELL_FILE: `${FLEETS_DIR}/cell.json`, FINISHING_FILE: `${FLEETS_DIR}/finishing.json`, ...env,
});

describe('loadPrinters', () => {
  it('loads the printers fleet, owned by the registry so printers join at runtime', () => {
    const fleet = loadPrinters(configOf());
    expect([fleet.siteId, fleet.fleetId, fleet.reset]).toEqual(['site-1', 'print-1', false]);
    expect(fleet.machines.map((machine) => machine.machineId)).toEqual(['p1s-01', 'p1s-02', 'p1s-03']);
    expect(fleet.machines[1].attributes).toMatchObject({ model: 'P1S', bay: 2 });
    expect(Machines.exitRole(fleet)).toBe(ROLE.PRINT_UNLOAD);
    expect(Machines.operatorRole(fleet)).toBe(ROLE.PRINT_SERVICING);
  });

  it('throws for a file that is not there', () => {
    expect(() => loadPrinters(configOf({ PRINTERS_FILE: resolve(__dirname, 'no-such-fleet.json') }))).toThrow();
  });
});

describe('the other fleets', () => {
  it('loads the cell, finishing and the lens line', () => {
    const config = configOf();
    expect(loadCell(config).machines.map((m) => [m.machineId, Machines.machineRole(m)])).toEqual([['gantry-01', ROLE.GANTRY]]);
    expect(loadFinishing(config).machines.map((m) => [m.machineId, Machines.machineRole(m)])).toEqual([
      ['glue-01', ROLE.GLUER], ['glue-02', ROLE.GLUER], ['trim-01', ROLE.TRIMMER], ['trim-02', ROLE.TRIMMER],
    ]);
    const lens = loadLensLine(config);
    expect([lens.fleetId, ...lens.machines.map((m) => Machines.machineRole(m))]).toEqual(['line-1', ROLE.EDGE_CELL, ROLE.MOUNT_CELL, ROLE.INSPECT_CELL]);
    expect(Machines.receiverRoles(lens)).toContain(ROLE.HAND_MOUNT);
  });

  it('runs every fleet, the gantry with a codec made for its fleet that takes its two moves', () => {
    const fleets = siteFleets(configOf(), 'line/v1');
    expect(fleets.map((f) => f.fleetId)).toEqual(['print-1', 'cell-1', 'finish-1', 'line-1']);
    const make = fleets[1].codec as ReturnType<typeof gantryCodec>;
    const codec = make(fleets[1]);
    expect(Machines.declaredRowOps(codec)).toEqual(Object.values(GANTRY_OP));
    expect(Machines.rowOpArgs(codec)[GANTRY_OP.UNLOAD_PLATE]).toMatchObject({ required: ['printer', 'plateId'] });
  });
});

describe('stationRecipe', () => {
  const printer = loadPrinters(configOf()).machines[0];

  it('returns a recipe each shipped machine declares', () => {
    const config = configOf();
    for (const machine of [...loadPrinters(config).machines, ...loadCell(config).machines, ...loadFinishing(config).machines, ...loadLensLine(config).machines]) {
      const recipe = stationRecipe(machine);
      expect(machine.recipes[recipe.id]).toContain(recipe.version);
    }
  });

  it('takes the first recipe at its newest version', () => {
    const many: MachineDef = { ...printer, recipes: { 'RCP-A': ['1', '2', '3'], 'RCP-B': ['1'] } };
    expect(stationRecipe(many)).toEqual({ id: 'RCP-A', version: '3' });
  });

  it('throws for a machine with no recipe, or a recipe with no version', () => {
    expect(() => stationRecipe({ ...printer, recipes: {} })).toThrow(`machine ${printer.machineId} declares no recipe`);
    expect(() => stationRecipe({ ...printer, recipes: { 'RCP-A': [] } })).toThrow('declares no recipe');
  });
});
