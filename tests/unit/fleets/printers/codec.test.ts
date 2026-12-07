import { Machines } from '@hotmeshio/long-tail';
import { describe, expect, it } from 'vitest';

import { printerCodec } from '../../../../src/fleets/printers/codec';
import { PRINTER_OP } from '../../../../src/modules/constants';
import { rowOpForm, rowOpNames } from '../../../helpers/row-ops';

const { OP } = Machines;

describe('printerCodec', () => {
  const codec = printerCodec('line/v1')({ siteId: 'site-1', fleetId: 'printers', machines: [] });

  it('offers the controls of a print', () => {
    expect(codec.controlOps).toEqual([OP.PAUSE, OP.RESUME, OP.CANCEL]);
  });

  it('offers the print speed and the chamber light, each with a form', () => {
    expect(rowOpNames(codec)).toEqual([PRINTER_OP.PRINT_SPEED, PRINTER_OP.CHAMBER_LIGHT]);
    for (const op of rowOpNames(codec)) expect(rowOpForm(codec, op)).toMatchObject({ type: 'object', description: expect.any(String) });
  });

  it('lists the same commands the dashboard reads', () => {
    expect(Machines.declaredControlOps(codec)).toEqual([OP.PAUSE, OP.RESUME, OP.CANCEL]);
    expect(Machines.declaredRowOps(codec)).toEqual([PRINTER_OP.PRINT_SPEED, PRINTER_OP.CHAMBER_LIGHT]);
  });

  it('sends the print speed as print.print_speed and the light as system.ledctrl', () => {
    const fleet = { siteId: 'site-1', fleetId: 'printers', machines: [{ machineId: 'p1s-01', address: 'PRN-001' }] } as never;
    const bambu = printerCodec('line/v1')(fleet);
    const ident = Machines.identOf(fleet, 'p1s-01');
    const wire = (op: string, args: Record<string, unknown>) => bambu.encode(ident, { cmdId: 'c1', op, args } as never);
    const [speed] = wire(PRINTER_OP.PRINT_SPEED, { level: 'sport' });
    expect(speed.topic).toBe('line/v1/site-1/printers/PRN-001/request');
    expect(JSON.parse(speed.payload)).toEqual({ print: { sequence_id: 'c1', command: 'print_speed', param: '3' } });
    expect(wire(PRINTER_OP.PRINT_SPEED, { level: 'warp' })).toEqual([]);
    const [light] = wire(PRINTER_OP.CHAMBER_LIGHT, { mode: 'off' });
    expect(JSON.parse(light.payload).system).toMatchObject({ sequence_id: 'c1', command: 'ledctrl', led_node: 'chamber_light', led_mode: 'off' });
  });
});
