import type { FleetDef } from '@hotmeshio/long-tail';

import { FLEET } from '../modules/constants';
import type { LineCodec } from './command-codec';
import { gantryCodec } from './gantry/codec';
import { printerCodec } from './printers/codec';
import { stationCodec } from './stations/codec';

export { GANTRY_COMMANDS } from './gantry/commands';
export { PRINTER_COMMANDS } from './printers/commands';
export { STATION_COMMANDS } from './stations/commands';

/** The codec of each fleet on a site, keyed as Long Tail reads them. */
export function fleetCodecs(siteId: string, root: string): Record<string, (fleet: FleetDef) => LineCodec> {
  return {
    [`${siteId}/${FLEET.PRINTERS}`]: printerCodec(root),
    [`${siteId}/${FLEET.GANTRY}`]: gantryCodec(root),
    [`${siteId}/${FLEET.STATIONS}`]: stationCodec(root),
  };
}
