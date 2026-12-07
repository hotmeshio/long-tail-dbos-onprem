import { Machines } from '@hotmeshio/long-tail';
import { describe, expect, it } from 'vitest';

import { PRINTER_COMMANDS } from '../../../../src/fleets/printers/commands';
import { LIGHT_MODE, PRINT_SPEED, PRINTER_OP } from '../../../../src/modules/constants';

const { OP } = Machines;

describe('PRINTER_COMMANDS', () => {
  it('declares pause, resume and cancel (print.stop) as the controls of a print', () => {
    expect(PRINTER_COMMANDS.controls.map(({ op }) => op)).toEqual([OP.PAUSE, OP.RESUME, OP.CANCEL]);
  });

  it('declares the print speed with every level, starting at standard', () => {
    const speed = PRINTER_COMMANDS.own.find(({ op }) => op === PRINTER_OP.PRINT_SPEED);
    expect(speed?.args?.level).toMatchObject({ enum: Object.values(PRINT_SPEED), default: PRINT_SPEED.STANDARD });
    expect(speed?.required).toEqual(['level']);
  });

  it('declares the chamber light as on or off', () => {
    const light = PRINTER_COMMANDS.own.find(({ op }) => op === PRINTER_OP.CHAMBER_LIGHT);
    expect(light?.args?.mode).toMatchObject({ type: 'string', enum: [LIGHT_MODE.ON, LIGHT_MODE.OFF], default: LIGHT_MODE.ON });
    expect(light?.required).toEqual(['mode']);
  });

  it('says what each command does and names the printer request it stands for', () => {
    for (const command of [...PRINTER_COMMANDS.controls, ...PRINTER_COMMANDS.own]) {
      expect(command.does).toMatch(/\((print|system)\.[a-z_]+\)/);
    }
  });
});
