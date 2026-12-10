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
    route: 'The printer goes to print servicing with the print aboard',
    recovery: 'The crew resumes the print, or calls it lost: then the unit goes to the reviewer and prints again',
  },
  {
    id: PRINTER_FAULT.FILAMENT_OUT,
    area: AREA.PRINTER,
    label: 'Filament runs out',
    emits: `\`print_error\` ${PRINTER_CODE.FILAMENT_OUT} at 50%, \`gcode_state\` PAUSE`,
    route: 'The printer goes to print servicing with the print aboard',
    recovery: 'The crew loads a spool and resumes, or calls the print lost',
  },
  {
    id: PRINTER_FAULT.FAILED,
    area: AREA.PRINTER,
    label: 'Print fails',
    emits: '`gcode_state` FAILED at 60%',
    route: 'The print is withdrawn: the unit goes to the reviewer, the printer to print servicing',
    recovery: 'The reviewer prints it again; the crew cleans the plate and signs the printer back',
  },
];
