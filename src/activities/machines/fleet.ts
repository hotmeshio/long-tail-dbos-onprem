import { Machines, type MachineDef } from '@hotmeshio/long-tail';

import { requestApi } from '../../lib/api-request';
import { signIn } from '../../lib/floor-client';
import { log } from '../../lib/logger';
import { loadConfig } from '../../modules/config';
import { LINE_DEFAULT, LOG_EVENTS, type FleetId } from '../../modules/constants';
import type { FleetRegistry } from '../../services/retire-stale';

/** A machine as its twin addresses it. */
export interface ProvisionedMachine {
  siteId: string;
  fleetId: FleetId;
  machineId: string;
  serialNumber: string;
  process: string;
  /** The production line it serves. */
  line: string;
  attributes: Record<string, string | number | boolean>;
  printTimeout: string;
  moveTimeout: string;
}

async function adminToken(baseUrl: string): Promise<string> {
  const { admin } = loadConfig();
  if (!admin.password) throw new Error('LT_ADMIN_PASSWORD is required to add a machine to a fleet');
  return signIn(baseUrl, { username: admin.user, password: admin.password });
}

/**
 * Add the machine to its fleet in the registry. The start config seeds every
 * fleet, so the machine joins one that is there. A machine already in the
 * registry is left as it is.
 */
export async function addMachine(fleetId: FleetId, machine: MachineDef): Promise<ProvisionedMachine> {
  const config = loadConfig();
  const siteId = config.siteId;
  const baseUrl = `http://127.0.0.1:${config.port}`;
  const serialNumber = machine.address ?? machine.machineId;
  const provisioned: ProvisionedMachine = {
    siteId,
    fleetId,
    machineId: machine.machineId,
    serialNumber,
    process: machine.process,
    line: machine.line ?? LINE_DEFAULT,
    attributes: machine.attributes ?? {},
    printTimeout: config.print.timeout,
    moveTimeout: config.gantry.moveTimeout,
  };

  const listed = await Machines.listMachines({ site: siteId, fleet: fleetId, limit: Machines.MAX_MACHINE_PAGE });
  if (listed.machines.some((row) => row.machineId === machine.machineId)) return provisioned;

  const token = await adminToken(baseUrl);
  await requestApi(baseUrl, { method: 'PUT', path: `/api/machines/lines/${siteId}/${fleetId}/machines/${machine.machineId}`, token, body: { machine } });
  log(LOG_EVENTS.MACHINE_PROVISIONED, { siteId, fleetId, machineId: machine.machineId });
  return provisioned;
}

/** The site's fleets as the registry holds them, and the retiring of one. */
export function fleetRegistry(): FleetRegistry {
  const config = loadConfig();
  const siteId = config.siteId;
  const baseUrl = `http://127.0.0.1:${config.port}`;
  return {
    listFleetIds: async () => (await Machines.listLines({ site: siteId })).lines.map((line) => line.lineId),
    retireFleet: async (fleetId) => {
      const token = await adminToken(baseUrl);
      await requestApi(baseUrl, { method: 'DELETE', path: `/api/machines/lines/${siteId}/${fleetId}`, token });
    },
  };
}
