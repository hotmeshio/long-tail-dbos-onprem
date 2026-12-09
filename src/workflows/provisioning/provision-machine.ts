import { DBOS } from '@dbos-inc/dbos-sdk';

import * as fleetActivities from '../../activities/machines/fleet';
import { defineMachine, type MachineRequest } from '../../floor/machine-request';
import { proxySteps } from '../../lib/durable';
import { FLEET, LINE_DEFAULT, NOZZLE_DEFAULT, PLATE_TYPE_DEFAULT, WORKFLOW } from '../../modules/constants';
import { gantryTwinWorkflow } from '../twins/gantry/gantry-twin';
import { printerTwinWorkflow } from '../twins/printer/printer-twin';
import { stationTwinWorkflow } from '../twins/station/station-twin';
import { readTwinSeat } from '../twins/twin-runs';

const { addMachine } = proxySteps(fleetActivities);

export interface ProvisionResult {
  machineId: string;
  serialNumber: string;
  /** The twin that speaks for the machine. */
  twin: string;
  /** True when this run started the twin. */
  started: boolean;
}

/**
 * Bring one machine onto the floor: add it to its fleet, then start the twin
 * that speaks for it. A machine whose twin is running keeps that twin; a
 * machine whose twin has ended gets a new one.
 */
export async function provisionMachine(input: MachineRequest | { data: MachineRequest }): Promise<ProvisionResult> {
  const { fleetId, machine } = defineMachine('data' in input ? input.data : input);

  // 1. The machine joins its fleet
  const added = await addMachine(fleetId, machine);
  const { siteId, machineId, serialNumber, attributes } = added;
  const position = Number(attributes.position ?? 0);

  // 2. A running twin keeps the machine
  const { workflowID, generation, running } = await readTwinSeat(machineId);
  if (running) return { machineId, serialNumber, twin: workflowID, started: false };

  // 3. Its twin starts
  const base = { siteId, fleetId, machineId, serialNumber, generation };
  if (fleetId === FLEET.PRINTER) {
    await DBOS.startWorkflow(printerTwinWorkflow, { workflowID })({
      ...base,
      position,
      printerModel: String(attributes.model ?? ''),
      filament: String(attributes.filament ?? ''),
      nozzle: String(attributes.nozzle ?? NOZZLE_DEFAULT),
      lineId: String(attributes.lineId ?? LINE_DEFAULT),
      printTimeout: added.printTimeout,
    });
  } else if (fleetId === FLEET.GANTRY) {
    await DBOS.startWorkflow(gantryTwinWorkflow, { workflowID })({
      ...base, position, moveTimeout: added.moveTimeout, plateType: String(attributes.plateType ?? PLATE_TYPE_DEFAULT),
    });
  } else {
    await DBOS.startWorkflow(stationTwinWorkflow, { workflowID })({ ...base, process: added.process });
  }
  return { machineId, serialNumber, twin: workflowID, started: true };
}

export const provisionMachineWorkflow = DBOS.registerWorkflow(provisionMachine, { name: WORKFLOW.PROVISION_MACHINE });
