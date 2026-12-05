import { DBOS } from '@dbos-inc/dbos-sdk';
import { CallbackEventAdapter, Machines, eventRegistry } from '@hotmeshio/long-tail';

import type { MachineRef } from '../activities/plan';
import { loadCell, loadPrinters } from '../config/fleets';
import { log } from '../lib/logger';
import type { AppConfig } from '../modules/config';
import { LOG_EVENTS } from '../modules/constants';
import { printerTwinWorkflow, twinWorkflowId } from '../workflows/printer-twin';
import { stationTwinWorkflow } from '../workflows/station-twin';

const FLEET_EVENTS = 'machine.line.>';
const PAGE = 500;

const refOf = (row: Machines.MachineIndexRow): MachineRef => ({ siteId: row.siteId, fleetId: row.fleetId, machineId: row.machineId, role: row.role });

/**
 * Every machine in service has a twin, started once under its machine's own
 * workflow id; DBOS recovers the ones already running. This runs at boot and
 * whenever a fleet changes, so a printer added from the dashboard has a twin
 * a moment later, with no restart.
 */
export async function startTwins(config: AppConfig): Promise<number> {
  const printers = loadPrinters(config);
  const cell = loadCell(config);
  const gantry = Machines.machineById(cell, config.cell.gantry);
  const gantryRef: MachineRef = { siteId: cell.siteId, fleetId: cell.fleetId, machineId: gantry.machineId, role: Machines.machineRole(gantry) };
  const { machines } = await Machines.listMachines({ limit: PAGE });
  let started = 0;
  for (const row of machines.filter((m) => m.enabled)) {
    const ref = refOf(row);
    const workflowID = twinWorkflowId(ref);
    if (await DBOS.getWorkflowStatus(workflowID)) continue;
    if (row.siteId === printers.siteId && row.fleetId === printers.fleetId) {
      await DBOS.startWorkflow(printerTwinWorkflow, { workflowID })({
        printer: ref, serialNumber: row.address ?? row.machineId, gantry: gantryRef,
        moveTimeout: config.cell.moveTimeout, serviceEvery: config.cell.serviceEvery,
      });
    } else {
      await DBOS.startWorkflow(stationTwinWorkflow, { workflowID })({ station: ref });
    }
    started += 1;
  }
  log(LOG_EVENTS.TWINS_STARTED, { twins: started });
  return started;
}

/** Start the twins of machines that join a fleet while the site runs. */
export function followFleets(config: AppConfig): () => void {
  const callbacks = eventRegistry.getAdapter(CallbackEventAdapter);
  if (!callbacks) return () => undefined;
  return callbacks.on(FLEET_EVENTS, () => {
    void startTwins(config).catch((err) => log(LOG_EVENTS.TWINS_STARTED, { error: err instanceof Error ? err.message : String(err) }));
  });
}
