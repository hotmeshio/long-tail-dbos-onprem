import { readFileSync } from 'node:fs';

import { defineMachine, type MachineRequest } from './machine-request';

/**
 * A floor declared in a file (SITE_FLOOR=file, SITE_FLOOR_FILE=<path>): the
 * machines of a real site or a simulator, each as Provision Machine takes it.
 *
 *   { "machines": [{ "fleetId": "gantry", "machineId": "gantry-01", "serialNumber": "gantry-01", "line": "cell-0" }, ...] }
 *
 * `{site}` anywhere in the file reads as the site's id, so one file serves any
 * site whose machines are named after it. Every machine is checked as it would
 * be provisioned, so a bad file fails the site at start, naming the entry.
 */
export const SITE_TOKEN = '{site}';

export function readFloorFile(path: string, siteId: string): MachineRequest[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8').replaceAll(SITE_TOKEN, siteId));
  } catch (err) {
    throw new Error(`SITE_FLOOR_FILE ${path} is not readable JSON`, { cause: err });
  }
  return floorOf(parsed, path);
}

/** The machines a floor file declares; throws naming the first entry that is wrong. */
export function floorOf(parsed: unknown, path: string): MachineRequest[] {
  const machines = (parsed as { machines?: unknown })?.machines;
  if (!Array.isArray(machines) || !machines.length) throw new Error(`${path} must hold a non-empty "machines" list`);
  const seen = new Map<string, number>();
  machines.forEach((entry, i) => {
    try {
      defineMachine(entry as MachineRequest);
    } catch (err) {
      throw new Error(`${path} machines[${i}]: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
    }
    // Two machines may not share an id, or an address on the wire
    for (const key of new Set([entry.machineId, entry.serialNumber].filter(Boolean) as string[])) {
      if (seen.has(key)) throw new Error(`${path} machines[${i}]: "${key}" is also machines[${seen.get(key)}]`);
      seen.set(key, i);
    }
  });
  return machines as MachineRequest[];
}
