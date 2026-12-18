import { Machines, type MachineDef } from '@hotmeshio/long-tail';

import { ApiRequestError, requestApi } from '../../lib/api-request';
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
/**
 * A stored definition brought up to the contract the code declares: how the
 * gateway paces the machine, and whether a station has a reject area. Null
 * when it already matches; every other fact stays as the registry holds it.
 */
export function upgradeDefinition(stored: MachineDef, fresh: MachineDef): MachineDef | null {
  const rejectArea = (def: MachineDef) => (def.attributes as Record<string, unknown> | undefined)?.rejectArea === true;
  if (stored.paceBy === fresh.paceBy && rejectArea(stored) === rejectArea(fresh)) return null;
  const { paceBy: _paced, ...rest } = stored;
  const attributes: Record<string, unknown> = { ...(stored.attributes ?? {}) };
  if (rejectArea(fresh)) attributes.rejectArea = true;
  else delete attributes.rejectArea;
  return { ...rest, ...(fresh.paceBy ? { paceBy: fresh.paceBy } : {}), attributes } as MachineDef;
}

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

  // A machine already in the registry keeps its facts, brought up to the declared contract; its twin takes them.
  const stored = await Machines.machineOf(siteId, fleetId, machine.machineId);
  const token = stored ? undefined : await adminToken(baseUrl);
  if (stored) {
    const upgraded = upgradeDefinition(stored.machine, machine);
    if (!upgraded) return provisionedOf(provisioned, stored.machine);
    await requestApi(baseUrl, { method: 'PUT', path: `/api/machines/lines/${siteId}/${fleetId}/machines/${machine.machineId}`, token: await adminToken(baseUrl), body: { machine: upgraded } });
    log(LOG_EVENTS.MACHINE_UPGRADED, { siteId, fleetId, machineId: machine.machineId });
    return provisionedOf(provisioned, upgraded);
  }

  await requestApi(baseUrl, { method: 'PUT', path: `/api/machines/lines/${siteId}/${fleetId}/machines/${machine.machineId}`, token, body: { machine } });
  log(LOG_EVENTS.MACHINE_PROVISIONED, { siteId, fleetId, machineId: machine.machineId });
  return provisioned;
}

/** A provisioned machine as the registry holds it. */
function provisionedOf(requested: ProvisionedMachine, stored: MachineDef): ProvisionedMachine {
  return {
    ...requested,
    serialNumber: stored.address ?? stored.machineId,
    process: stored.process,
    line: stored.line ?? LINE_DEFAULT,
    attributes: stored.attributes ?? {},
  };
}

/** What became of a change to a machine's settings: made, or refused with the registry's reason. */
export type SettingsOutcome = { ok: true; machine: MachineDef } | { ok: false; refusal: string };

/** Refusals the registry gives for a change that breaks the fleet's rules or a stale read. */
const REFUSED = new Set([409, 422]);

/**
 * Change a machine's facts in the registry. The fleet's unique rules decide: a position
 * already taken is refused with the registry's reason, and nothing is written. A change
 * that alters nothing writes nothing, so a retried step is safe.
 */
export async function changeMachine(fleetId: FleetId, machineId: string, change: Machines.MachineChange): Promise<SettingsOutcome> {
  const config = loadConfig();
  const baseUrl = `http://127.0.0.1:${config.port}`;
  const token = await adminToken(baseUrl);
  try {
    const out = await requestApi<{ machine: MachineDef }>(baseUrl, {
      method: 'PATCH', path: `/api/machines/lines/${config.siteId}/${fleetId}/machines/${machineId}`, token, body: { change },
    });
    log(LOG_EVENTS.MACHINE_CHANGED, { siteId: config.siteId, fleetId, machineId, change });
    return { ok: true, machine: out.machine };
  } catch (err) {
    if (err instanceof ApiRequestError && err.status !== undefined && REFUSED.has(err.status)) {
      return { ok: false, refusal: String((err.body as { error?: unknown } | undefined)?.error ?? err.message) };
    }
    throw err;
  }
}

/** The machine as the registry holds it now. */
export async function readMachine(fleetId: FleetId, machineId: string): Promise<MachineDef | null> {
  return (await Machines.machineOf(loadConfig().siteId, fleetId, machineId))?.machine ?? null;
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
