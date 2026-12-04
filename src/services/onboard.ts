import type { MachineDef } from '@hotmeshio/long-tail';

import { requestApi } from '../lib/api-request';

type Attributes = NonNullable<MachineDef['attributes']>;

export interface NewMachine {
  siteId: string;
  fleetId: string;
  machineId: string;
  address?: string;
  /** Merged over the attributes of the machine it copies. */
  attributes?: Attributes;
}

interface IndexedMachine {
  machineId: string;
  process: string;
  definition: MachineDef;
}

/** A new machine made like one already in the fleet: the same process, recipes and capabilities. */
export function machineLike(template: MachineDef, machine: NewMachine): MachineDef {
  const { address: _address, attributes, ...rest } = template;
  const merged = { ...attributes, ...machine.attributes };
  return {
    ...rest,
    machineId: machine.machineId,
    description: template.description.split(template.machineId).join(machine.machineId),
    ...(machine.address ? { address: machine.address } : {}),
    ...(Object.keys(merged).length ? { attributes: merged } : {}),
  };
}

/**
 * Add a machine to a running fleet through the Long Tail API. The fleet's
 * gateway takes it on at once and the site starts its twin; nothing restarts.
 */
export async function addMachine(baseUrl: string, token: string, machine: NewMachine, process?: string): Promise<MachineDef> {
  // 1. A machine in the fleet to copy
  const query = new URLSearchParams({ site: machine.siteId, fleet: machine.fleetId, sort: 'fleet' });
  if (process) query.set('process', process);
  const { machines } = await requestApi<{ machines: IndexedMachine[] }>(baseUrl, { method: 'GET', path: `/api/machines/machines?${query}`, token });
  if (machines.some((m) => m.machineId === machine.machineId)) throw new Error(`${machine.machineId} is already in ${machine.fleetId}`);
  const template = machines[0]?.definition;
  if (!template) throw new Error(`no machine in ${machine.siteId}/${machine.fleetId}${process ? ` with process ${process}` : ''} to copy`);

  // 2. Put the new one in the fleet
  const def = machineLike(template, machine);
  const path = `/api/machines/lines/${encodeURIComponent(machine.siteId)}/${encodeURIComponent(machine.fleetId)}/machines/${encodeURIComponent(machine.machineId)}`;
  await requestApi(baseUrl, { method: 'PUT', path, token, body: { machine: def } });
  return def;
}
