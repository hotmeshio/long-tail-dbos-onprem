import { FLEET, PROCESS, ROLE, type FleetId, type StationProcess } from '../modules/constants';
import { defineMachine, type FloorMachine, type MachineRequest } from './machine-request';

export type { FloorMachine } from './machine-request';

function printer(n: number): MachineRequest {
  const id = String(n).padStart(2, '0');
  return { fleetId: FLEET.PRINTERS, machineId: `p1s-${id}`, serialNumber: `PRN-0${id}`, position: n };
}

const station = (machineId: string, process: StationProcess, recipe: string, description: string): MachineRequest => ({
  fleetId: FLEET.STATIONS, machineId, process, recipe, description,
});

/** The machines the tutorial floor runs, as the site is asked to add them. */
export const tutorialMachines: MachineRequest[] = [
  printer(1),
  printer(2),
  printer(3),
  { fleetId: FLEET.GANTRY, machineId: 'gantry-01' },
  station('edge-01', PROCESS.EDGING, 'RCP-EDGE-A', 'Lens edger'),
  station('mount-01', PROCESS.MOUNTING, 'RCP-MOUNT-A', 'Lens mounter'),
  station('inspect-01', PROCESS.INSPECTING, 'RCP-INSPECT-A', 'Final inspection'),
];

/** The same machines, fully defined: three printers in a row, the gantry over them, three stations on a conveyor. */
export const tutorialFloor: FloorMachine[] = tutorialMachines.map(defineMachine);

/** The order queues each fleet's machines take work from. */
export const FLEET_RECEIVERS: Record<FleetId, string[]> = {
  [FLEET.PRINTERS]: [ROLE.PRINTING],
  [FLEET.GANTRY]: [ROLE.HARVESTING, ROLE.PLATING],
  [FLEET.STATIONS]: [ROLE.EDGING, ROLE.MOUNTING, ROLE.INSPECTING],
};
