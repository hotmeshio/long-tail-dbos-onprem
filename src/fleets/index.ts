import type { FleetDef } from '@hotmeshio/long-tail';

import { FLEET } from '../modules/constants';
import type { LineCodec } from './command-codec';
import { gantryCodec } from './gantry/codec';
import { printerCodec } from './printer/codec';
import { stationCodec } from './station/codec';

export { GANTRY_COMMANDS } from './gantry/commands';
export { PRINTER_COMMANDS } from './printer/commands';
export { STATION_COMMANDS } from './station/commands';

/** The codec of each fleet on a site, keyed as Long Tail reads them. */
export function fleetCodecs(siteId: string, root: string, timezone: string): Record<string, (fleet: FleetDef) => LineCodec> {
  return {
    [`${siteId}/${FLEET.PRINTER}`]: printerCodec(root),
    [`${siteId}/${FLEET.GANTRY}`]: gantryCodec(root, timezone),
    [`${siteId}/${FLEET.STATION}`]: stationCodec(root, timezone),
  };
}
