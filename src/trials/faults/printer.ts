import { AREA } from '../program';
import type { Fault } from './fault';

/** What a printer can do wrong in a trial, as a Bambu P1S reports it. */
export const PRINTER_FAULT = { PAUSED: 'print-paused', FILAMENT_OUT: 'filament-out', FAILED: 'print-failed' } as const;

/** `print_error` codes the mock printer pauses on. */
export const PRINTER_CODE = { NOZZLE_TEMPERATURE: '0300-8008', FILAMENT_OUT: '07FF-8011' } as const;

export const PRINTER_FAULTS: Fault[] = [
  {
    id: PRINTER_FAULT.PAUSED,
    area: AREA.PRINTER,
    label: 'Paused by an error',
    emits: `\`print_error\` ${PRINTER_CODE.NOZZLE_TEMPERATURE} at 40%, \`gcode_state\` PAUSE`,
    impact: 'The printer stops part way with the print on its plate; the print can carry on once the nozzle is back in range',
    route: 'The printer goes to print servicing with the print aboard',
    recovery: 'The crew resumes the print, or calls it lost: then the unit goes to automated reviewing and prints again',
  },
  {
    id: PRINTER_FAULT.FILAMENT_OUT,
    area: AREA.PRINTER,
    label: 'Filament runs out',
    emits: `\`print_error\` ${PRINTER_CODE.FILAMENT_OUT} at 50%, \`gcode_state\` PAUSE`,
    impact: 'The printer stops part way with the print on its plate; a new spool lets it carry on',
    route: 'The printer goes to print servicing with the print aboard',
    recovery: 'The crew loads a spool and resumes, or calls the print lost',
  },
  {
    id: PRINTER_FAULT.FAILED,
    area: AREA.PRINTER,
    label: 'Print fails',
    emits: '`gcode_state` FAILED at 60%',
    impact: 'The print is ruined on its plate: scrap, and the plate needs cleaning before it prints again',
    route: 'The print is withdrawn: the unit goes to automated reviewing, the printer to print servicing',
    recovery: 'The reviewer prints it again; the crew cleans the plate and signs the printer back',
  },
];
