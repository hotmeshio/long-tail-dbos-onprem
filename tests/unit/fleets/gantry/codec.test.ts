import { describe, expect, it } from 'vitest';

import { gantryCodec } from '../../../../src/fleets/gantry/codec';
import { GANTRY_OP } from '../../../../src/modules/constants';
import { rowOpForm, rowOpNames } from '../../../helpers/row-ops';

describe('gantryCodec', () => {
  const codec = gantryCodec('line/v1')({ siteId: 'site-1', fleetId: 'gantry', machines: [] });

  const moves = [GANTRY_OP.LOAD_PLATE, GANTRY_OP.UNLOAD_PLATE, GANTRY_OP.SWAP_PLATE];

  it('offers the plate moves and the comm check, each with a form', () => {
    expect(rowOpNames(codec)).toEqual([...moves, GANTRY_OP.COMM_CHECK]);
    for (const op of moves) expect(rowOpForm(codec, op).required).toContain('printer');
    expect(rowOpForm(codec, GANTRY_OP.COMM_CHECK).required).toEqual([]);
  });

  it('offers no control ops', () => {
    expect(codec.controlOps).toEqual([]);
  });

  it('says in each form what the gantry reports during the move', () => {
    for (const op of moves) expect(rowOpForm(codec, op).description).toMatch(/reports/);
  });
});
