import { FLEET, PROCESS, ROLE, STATION_FLEET, type FleetId, type StationProcess } from '../modules/constants';
import { LINE, MANUAL_CELL } from '../modules/manual-line';
import { defineMachine, type FloorMachine, type MachineRequest } from './machine-request';

export type { FloorMachine } from './machine-request';

function printer(n: number): MachineRequest {
  const id = String(n).padStart(2, '0');
  return { fleetId: FLEET.PRINTER, machineId: `p1s-${id}`, serialNumber: `PRN-0${id}`, position: n };
}

/** A printer on the manual line, in its own cell: positions start again at 1 on that line. */
const manualPrinter = (n: number, position: number): MachineRequest => ({ ...printer(n), position, line: LINE.MANUAL, cell: MANUAL_CELL });

/** A station on the line, in its process's fleet: its id is its station id, and its UUID names it on the wire. */
const station = (machineId: string, uuid: string, process: StationProcess, recipe: string, description: string): MachineRequest => ({
  fleetId: STATION_FLEET[process], machineId, serialNumber: uuid, recipe, description,
});

/** The machines the tutorial floor runs, as the site is asked to add them. */
export const tutorialMachines: MachineRequest[] = [
  printer(1),
  printer(2),
  printer(3),
  printer(4),
  { fleetId: FLEET.GANTRY, machineId: 'gantry-01' },
  station('mount-01', '448d15be-e04b-4cdc-9900-043b21b634b3', PROCESS.MOUNTING, 'REC-MOUNT-STD', 'Lens mounter'),
  station('edge-01', 'c709ebb8-f0d3-4313-a781-b455b29d5db0', PROCESS.EDGING, 'REC-EDGE-STD', 'Lens edger'),
  station('inspect-01', 'f7a17f67-15f4-422f-a12e-ee91119604d3', PROCESS.INSPECTING, 'REC-INSPECT-STD', 'Final inspection'),
  manualPrinter(5, 1),
  manualPrinter(6, 2),
  manualPrinter(7, 3),
  manualPrinter(8, 4),
];

/**
 * The same machines, fully defined. Line-01 is automated: four printers in a
 * row, the gantry over them, three stations on a conveyor. Line-02 is manual:
 * four printers whose frames people harvest, glue, trim and inspect by hand.
 */
export const tutorialFloor: FloorMachine[] = tutorialMachines.map(defineMachine);

/** The order queues each fleet's machines take work from. */
export const FLEET_RECEIVERS: Record<FleetId, string[]> = {
  [FLEET.PRINTER]: [ROLE.PRINTING],
  [FLEET.GANTRY]: [ROLE.HARVESTING, ROLE.PLATING],
  [FLEET.MOUNTER]: [ROLE.MOUNTING],
  [FLEET.EDGER]: [ROLE.EDGING],
  [FLEET.INSPECTOR]: [ROLE.INSPECTING],
};
