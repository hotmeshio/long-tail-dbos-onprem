import type { Area } from '../program';
import type { Fault } from './fault';
import { GANTRY_FAULTS } from './gantry';
import { MANUAL_FAULTS } from './manual';
import { PACKAGING_FAULTS } from './packaging';
import { PRINTER_FAULTS } from './printer';
import { STATION_FAULTS } from './station';

export type { Fault } from './fault';
export { GANTRY_ALARM_CODE, GANTRY_FAULT, GANTRY_FAULTS } from './gantry';
export { FRAME_FAIL_REASON, MANUAL_FAULT, MANUAL_FAULTS, SEND_BACK } from './manual';
export { PACKAGING_FAULTS } from './packaging';
export { PRINTER_CODE, PRINTER_FAULT, PRINTER_FAULTS } from './printer';
export { STATION_FAULT, STATION_FAULTS } from './station';

/** Every fault a trial can program, area by area. */
export const FAULTS: readonly Fault[] = [...PRINTER_FAULTS, ...GANTRY_FAULTS, ...STATION_FAULTS, ...PACKAGING_FAULTS, ...MANUAL_FAULTS];

/** The faults of one area. */
export const faultsOf = (area: Area): Fault[] => FAULTS.filter((fault) => fault.area === area);
