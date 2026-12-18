import { printersPerLine, siteLines } from '../modules/config';
import { FLEET, PROCESS, ROLE, STATION_FLEET, type FleetId, type StationProcess } from '../modules/constants';
import { LINE, MANUAL_CELL } from '../modules/manual-line';
import { defineMachine, type FloorMachine, type MachineRequest } from './machine-request';

export type { FloorMachine } from './machine-request';

/** The printers each line began with. They keep their ids when a line grows: p1s-01 to p1s-04 on line-01, p1s-05 to p1s-08 on line-02. */
const FIRST_ROW = 4;

/**
 * A printer's number on the floor, from its line (0 automated, 1 manual) and
 * its position: the first four of each line as the floor began, then the two
 * lines' further printers in turn, line-01's odd and line-02's even. A line
 * that grows never renumbers a printer already on the floor.
 */
export function printerNumber(line: 0 | 1, position: number): number {
  if (position <= FIRST_ROW) return line * FIRST_ROW + position;
  return 2 * FIRST_ROW + 2 * (position - FIRST_ROW) - 1 + line;
}

function printer(n: number, position: number): MachineRequest {
  const id = String(n).padStart(2, '0');
  return { fleetId: FLEET.PRINTER, machineId: `p1s-${id}`, serialNumber: `PRN-0${id}`, position };
}

/** A printer on the manual line, in its own cell: positions start again at 1 on that line. */
const manualPrinter = (n: number, position: number): MachineRequest => ({ ...printer(n, position), line: LINE.MANUAL, cell: MANUAL_CELL });

/** A station on the line, in its process's fleet: its id is its station id, and its UUID names it on the wire. */
const station = (machineId: string, uuid: string, process: StationProcess, recipe: string, description: string, rejectArea = false): MachineRequest => ({
  fleetId: STATION_FLEET[process], machineId, serialNumber: uuid, recipe, description, ...(rejectArea ? { rejectArea } : {}),
});

/** Numbers 1 to count. */
const upTo = (count: number) => Array.from({ length: count }, (_, at) => at + 1);

/** The gantry's permanent id on the wire. */
export const GANTRY_UUID = '3b9c1f4e-7a2d-4e55-9c1b-2f6a8d0e4b17';

/**
 * The machines the tutorial floor runs, as the site is asked to add them:
 * `perLine` printers on the automated line, and as many on the manual line
 * when the site runs it.
 */
export const tutorialMachinesOf = (perLine: number, manual = false): MachineRequest[] => [
  ...upTo(perLine).map((position) => printer(printerNumber(0, position), position)),
  // The gantry is named on the wire by its UUID, as every machine is.
  { fleetId: FLEET.GANTRY, machineId: 'gantry-01', serialNumber: GANTRY_UUID },
  // Neither station has a reject area on this floor: a scrapped plate is bypassed and pulled at the end of the line.
  station('cover-01', '448d15be-e04b-4cdc-9900-043b21b634b3', PROCESS.COVERING, 'REC-COVER-STD', 'Top cover assembly'),
  station('trim-01', 'c709ebb8-f0d3-4313-a781-b455b29d5db0', PROCESS.TRIMMING, 'REC-TRIM-STD', 'Laser trim'),
  ...(manual ? upTo(perLine).map((position) => manualPrinter(printerNumber(1, position), position)) : []),
];

/** The tutorial floor's machines at the size PRINTERS_PER_LINE sets, four printers a line by default; the manual line's only when LINES names it. */
export const tutorialMachines: MachineRequest[] = tutorialMachinesOf(printersPerLine(), siteLines().includes(LINE.MANUAL));

/**
 * The same machines, fully defined. Line-01 is automated: its printers in a
 * row, the gantry over them, and two stations on a conveyor, covering then
 * trimming. Line-02, when the site runs it, is manual: printers whose frames
 * people harvest, glue, trim and inspect by hand.
 */
export const tutorialFloor: FloorMachine[] = tutorialMachines.map(defineMachine);

/** The order queues each fleet's machines take work from. */
export const FLEET_RECEIVERS: Record<FleetId, string[]> = {
  [FLEET.PRINTER]: [ROLE.PRINTING],
  [FLEET.GANTRY]: [ROLE.HARVESTING, ROLE.PLATING],
  [FLEET.COVERER]: [ROLE.COVERING],
  [FLEET.TRIMMER]: [ROLE.TRIMMING],
};
