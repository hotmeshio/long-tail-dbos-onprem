import type { FleetDef, LTBrokerConfig } from '@hotmeshio/long-tail';

import { FACETS_OF_FLEET, UNIQUE_OF_FLEET } from '../config/machine-settings';
import { FLEET_RECEIVERS } from '../floor/tutorial-floor';
import { LINE_STATIONS } from '../floor/line-route';
import { FLEET, STATION_FLEET, WORKFLOW, type FleetId } from '../modules/constants';
import type { TopicRoots } from '../modules/config';
import type { LineCodec } from './command-codec';
import { gantryCodec } from './gantry/codec';
import { printerCodec } from './printer/codec';
import { stationCodec } from './station/codec';

export { GANTRY_COMMANDS } from './gantry/commands';
export { PRINTER_COMMANDS } from './printer/commands';
export { STATION_COMMANDS } from './station/commands';

/** A site's cells in the order a unit meets them: the printers, the gantry, then the stations along the route. */
export const FLEET_ORDER: FleetId[] = [FLEET.PRINTER, FLEET.GANTRY, ...LINE_STATIONS.map((process) => STATION_FLEET[process])];

/** The codec each fleet speaks: the printers Bambu's protocol under the site's own root, the gantry and the stations the line spec. */
function codecOf(fleetId: FleetId, roots: TopicRoots, timezone: string): (fleet: FleetDef) => LineCodec {
  if (fleetId === FLEET.PRINTER) return printerCodec(roots.printer);
  if (fleetId === FLEET.GANTRY) return gantryCodec(roots.spec, timezone);
  return stationCodec(roots.spec, timezone);
}

/**
 * The site's fleets, one per kind of machine, each with its codec, the queues
 * its machines take work from and its governors. Code seeds each fleet once;
 * its machines join through `provisionMachine`, which each fleet names so its
 * page on the dashboard links to the Provision Machine form. Each names the
 * tags its rows carry from the registry, and what no two machines may share.
 */
export function siteFleets(
  site: { siteId: string; roots: TopicRoots; timezone: string },
  governors: Partial<Record<FleetId, LTBrokerConfig[]>> = {},
): FleetDef[] {
  return FLEET_ORDER.map((fleetId, index) => ({
    siteId: site.siteId,
    fleetId,
    machines: [],
    reset: false,
    stage: index + 1,
    codec: codecOf(fleetId, site.roots, site.timezone),
    roles: { receivers: FLEET_RECEIVERS[fleetId] },
    provision: WORKFLOW.PROVISION_MACHINE,
    facets: FACETS_OF_FLEET[fleetId],
    ...(UNIQUE_OF_FLEET[fleetId] ? { unique: UNIQUE_OF_FLEET[fleetId] } : {}),
    ...(governors[fleetId]?.length ? { governors: governors[fleetId] } : {}),
  }));
}
