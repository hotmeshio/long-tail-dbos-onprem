import type { MachineDef } from '@hotmeshio/long-tail';

import { FLEET, PROCESS, ROLE, type FleetId } from '../modules/constants';

/** One machine as the site adds it: the fleet it joins and its definition. */
export interface FloorMachine {
  fleetId: FleetId;
  machine: MachineDef;
}

const BASE = { carrier: 'none' as const, changeoverSec: 0, materials: [], measurements: [], faults: {} };

function printer(n: number): FloorMachine {
  const id = String(n).padStart(2, '0');
  return {
    fleetId: FLEET.PRINTERS,
    machine: {
      ...BASE,
      role: ROLE.PRINTERS,
      machineId: `p1s-${id}`,
      address: `PRN-0${id}`,
      process: PROCESS.PRINT,
      description: `Frame printer ${n}`,
      cycleSec: 5,
      rejectReason: 'PRINT-FAILED',
      recipes: { 'print-file': ['1'] },
      queueDepth: 1,
      requireArtifact: true,
      attributes: { model: 'P1S', filament: 'PLA', nozzle: '0.4', position: n },
    },
  };
}

function station(machineId: string, process: string, recipe: string, description: string): FloorMachine {
  return {
    fleetId: FLEET.STATIONS,
    machine: {
      ...BASE,
      role: ROLE.STATIONS,
      machineId,
      process,
      description,
      cycleSec: 3,
      rejectReason: 'STATION-FAILED',
      recipes: { [recipe]: ['1'] },
      software: '1.4.0',
    },
  };
}

const gantry: FloorMachine = {
  fleetId: FLEET.GANTRY,
  machine: {
    ...BASE,
    role: ROLE.GANTRY,
    machineId: 'gantry-01',
    process: PROCESS.MOVE,
    description: 'Plate gantry over the printer row',
    cycleSec: 2,
    rejectReason: 'MOVE-FAILED',
    recipes: { 'move-plate': ['1'] },
  },
};

/** The machines the tutorial floor runs: three printers in a row, the gantry over them, three stations on a conveyor. */
export const tutorialFloor: FloorMachine[] = [
  printer(1),
  printer(2),
  printer(3),
  gantry,
  station('edge-01', PROCESS.EDGING, 'RCP-EDGE-A', 'Lens edger'),
  station('mount-01', PROCESS.MOUNTING, 'RCP-MOUNT-A', 'Lens mounter'),
  station('inspect-01', PROCESS.INSPECTING, 'RCP-INSPECT-A', 'Final inspection'),
];

/** The order queues each fleet's machines take work from. */
export const FLEET_RECEIVERS: Record<FleetId, string[]> = {
  [FLEET.PRINTERS]: [ROLE.PRINTING],
  [FLEET.GANTRY]: [ROLE.HARVESTING, ROLE.PLATING],
  [FLEET.STATIONS]: [ROLE.EDGING, ROLE.MOUNTING, ROLE.INSPECTING],
};
