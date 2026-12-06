import { DBOS } from '@dbos-inc/dbos-sdk';

import * as fleetActivities from '../activities/fleet';
import { defineMachine, type MachineRequest } from '../floor/machine-request';
import { proxySteps } from '../lib/durable';
import { FLEET, WORKFLOW, twinWorkflowId } from '../modules/constants';
import { gantryTwinWorkflow } from './gantry-twin';
import { printerTwinWorkflow } from './printer-twin';
import { stationTwinWorkflow } from './station-twin';

const { addMachine } = proxySteps(fleetActivities);

export interface ProvisionResult {
  machineId: string;
  serialNumber: string;
  twin: string;
}

/**
 * Bring one machine onto the floor: add it to its fleet, then start the twin
 * that speaks for it. Provisioning a machine twice leaves the first twin running.
 */
export async function provisionMachine(input: MachineRequest | { data: MachineRequest }): Promise<ProvisionResult> {
  const { fleetId, machine } = defineMachine('data' in input ? input.data : input);

  // 1. The machine joins its fleet
  const added = await addMachine(fleetId, machine);
  const { siteId, machineId, serialNumber, botExternalId, attributes } = added;
  const base = { siteId, fleetId, machineId, serialNumber, botExternalId };
  const position = Number(attributes.position ?? 0);

  // 2. Its twin starts
  const workflowID = twinWorkflowId(machineId);
  if (fleetId === FLEET.PRINTERS) {
    await DBOS.startWorkflow(printerTwinWorkflow, { workflowID })({
      ...base,
      position,
      printerModel: String(attributes.model ?? ''),
      filament: String(attributes.filament ?? ''),
      printTimeout: added.printTimeout,
    });
  } else if (fleetId === FLEET.GANTRY) {
    await DBOS.startWorkflow(gantryTwinWorkflow, { workflowID })({ ...base, position, moveTimeout: added.moveTimeout });
  } else {
    await DBOS.startWorkflow(stationTwinWorkflow, { workflowID })({ ...base, process: added.process });
  }
  return { machineId, serialNumber, twin: workflowID };
}

export const provisionMachineWorkflow = DBOS.registerWorkflow(provisionMachine, { name: WORKFLOW.PROVISION_MACHINE });
