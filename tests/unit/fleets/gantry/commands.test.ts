import { describe, expect, it } from 'vitest';

import { GANTRY_COMMANDS } from '../../../../src/fleets/gantry/commands';
import { GANTRY_OP } from '../../../../src/modules/constants';

describe('GANTRY_COMMANDS', () => {
  const [load, unload, swap, check] = GANTRY_COMMANDS.own;

  it('declares the plate moves, the comm check and no controls', () => {
    expect(GANTRY_COMMANDS.own.map(({ op }) => op)).toEqual([GANTRY_OP.LOAD_PLATE, GANTRY_OP.UNLOAD_PLATE, GANTRY_OP.SWAP_PLATE, GANTRY_OP.COMM_CHECK]);
    expect(GANTRY_COMMANDS.controls).toEqual([]);
  });

  it('asks a load for the printer, and takes its place in the row', () => {
    expect(load.required).toEqual(['printer']);
    expect(load.args?.printer).toMatchObject({ type: 'string', examples: ['PRN-001'] });
    expect(load.args?.position).toMatchObject({ type: 'integer' });
  });

  it('asks an unload for the printer and the plate on its bed', () => {
    expect(unload.required).toEqual(['printer', 'plateSerial']);
    expect(unload.args?.plateSerial).toMatchObject({ type: 'string', examples: [expect.stringMatching(/^PL-/)] });
  });

  it('asks a swap for the printer and the plate, and reloads unless told otherwise', () => {
    expect(swap.required).toEqual(['printer', 'plateSerial']);
    expect(swap.args?.reload).toMatchObject({ type: 'boolean', default: true });
  });

  it('asks a comm check for nothing', () => {
    expect(check.args).toBeUndefined();
    expect(check.required).toBeUndefined();
  });
});
