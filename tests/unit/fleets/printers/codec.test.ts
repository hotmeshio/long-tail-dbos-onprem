import { Machines } from '@hotmeshio/long-tail';
import { describe, expect, it } from 'vitest';

import { printerCodec } from '../../../../src/fleets/printers/codec';
import { PRINTER_OP } from '../../../../src/modules/constants';
import { rowOpForm, rowOpNames } from '../../../helpers/row-ops';

const { OP } = Machines;

describe('printerCodec', () => {
  const codec = printerCodec('line/v1')({ siteId: 'site-1', fleetId: 'printers', machines: [] });

  it('offers the controls of a print', () => {
    expect(codec.controlOps).toEqual([OP.PAUSE, OP.RESUME, OP.STOP]);
  });

  it('offers the print speed and the chamber light, each with a form', () => {
    expect(rowOpNames(codec)).toEqual([PRINTER_OP.PRINT_SPEED, PRINTER_OP.CHAMBER_LIGHT]);
    for (const op of rowOpNames(codec)) expect(rowOpForm(codec, op)).toMatchObject({ type: 'object', description: expect.any(String) });
  });

  it('lists the same commands the dashboard reads', () => {
    expect(Machines.declaredControlOps(codec)).toEqual([OP.PAUSE, OP.RESUME, OP.STOP]);
    expect(Machines.declaredRowOps(codec)).toEqual([PRINTER_OP.PRINT_SPEED, PRINTER_OP.CHAMBER_LIGHT]);
  });
});
