import type { MachineDef } from '@hotmeshio/long-tail';

import { FLEET, GANTRY_RECIPE, LINE_DEFAULT, NOZZLE_DEFAULT, PACE_BY_READY, PLATE_TYPE_DEFAULT, PROCESS, ROLE, type FleetId, type StationProcess } from '../modules/constants';

/** One machine as the site adds it: the fleet it joins and its definition. */
export interface FloorMachine {
  fleetId: FleetId;
  machine: MachineDef;
}

/** What a person says about a machine to add it. Empty reads as absent. */
export interface MachineRequest {
  fleetId: FleetId;
  machineId: string;
  serialNumber?: string;
  description?: string;
  /** A printer's place in the row, counted from 1. */
  position?: number;
  model?: string;
  filament?: string;
  /** The manufacturing line a printer serves. */
  lineId?: string;
  /** The one plate type a gantry handles. */
  plateType?: string;
  /** The step a station works. */
  process?: StationProcess | '';
  /** The recipe a station runs. */
  recipe?: string;
}

export const PRINTER_DEFAULTS = { model: 'P1S', filament: 'PLA', nozzle: NOZZLE_DEFAULT, lineId: LINE_DEFAULT } as const;
export const STATION_PROCESSES: StationProcess[] = [PROCESS.EDGING, PROCESS.MOUNTING, PROCESS.INSPECTING];

const BASE = { carrier: 'none' as const, changeoverSec: 0, materials: [], measurements: [], faults: {} };

function definePrinter(request: MachineRequest): MachineDef {
  const position = Number(request.position);
  if (!Number.isInteger(position) || position < 1) throw new Error(`printer ${request.machineId} needs a position of 1 or more`);
  return {
    ...BASE,
    role: ROLE.PRINTER,
    machineId: request.machineId,
    address: request.serialNumber || request.machineId,
    process: PROCESS.PRINT,
    description: request.description || `Frame printer ${position}`,
    cycleSec: 5,
    rejectReason: 'PRINT-FAILED',
    recipes: { 'print-file': ['1'] },
    // The twin paces a printer: it takes an order only idle with a blank plate. A P1S never says its part left the bed.
    requireArtifact: true,
    attributes: {
      model: request.model || PRINTER_DEFAULTS.model,
      filament: request.filament || PRINTER_DEFAULTS.filament,
      nozzle: PRINTER_DEFAULTS.nozzle,
      lineId: request.lineId || PRINTER_DEFAULTS.lineId,
      position,
    },
  };
}

function defineGantry(request: MachineRequest): MachineDef {
  return {
    ...BASE,
    role: ROLE.GANTRY,
    machineId: request.machineId,
    ...(request.serialNumber ? { address: request.serialNumber } : {}),
    process: PROCESS.MOVE,
    description: request.description || 'Plate gantry over the printer row',
    cycleSec: 2,
    rejectReason: 'MOVE-FAILED',
    recipes: { [GANTRY_RECIPE]: ['1'] },
    // One action at a time: the gateway sends the next once the gantry says it is ready for work.
    paceBy: PACE_BY_READY,
    attributes: { plateType: request.plateType || PLATE_TYPE_DEFAULT },
  };
}

function defineStation(request: MachineRequest): MachineDef {
  const { process, recipe } = request;
  if (!process || !STATION_PROCESSES.includes(process)) throw new Error(`station ${request.machineId} needs a process: ${STATION_PROCESSES.join(', ')}`);
  if (!recipe) throw new Error(`station ${request.machineId} needs a recipe`);
  return {
    ...BASE,
    role: ROLE.STATION,
    machineId: request.machineId,
    ...(request.serialNumber ? { address: request.serialNumber } : {}),
    process,
    description: request.description || `${process} station`,
    cycleSec: 3,
    rejectReason: 'STATION-FAILED',
    recipes: { [recipe]: ['1'] },
    software: '1.4.0',
  };
}

/** The full machine definition for a request, by the fleet it joins. */
export function defineMachine(request: MachineRequest): FloorMachine {
  const { fleetId, machineId } = request;
  if (!machineId) throw new Error('a machine needs a machineId');
  if (fleetId === FLEET.PRINTER) return { fleetId, machine: definePrinter(request) };
  if (fleetId === FLEET.GANTRY) return { fleetId, machine: defineGantry(request) };
  if (fleetId === FLEET.STATION) return { fleetId, machine: defineStation(request) };
  throw new Error(`unknown fleet "${fleetId}" for ${machineId}`);
}
