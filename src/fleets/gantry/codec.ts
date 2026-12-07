import type { FleetDef } from '@hotmeshio/long-tail';

import { commandCodec, type LineCodec } from '../command-codec';
import { GANTRY_COMMANDS } from './commands';

/** The gantry's codec: the generic wire, with the plate moves it takes. */
export function gantryCodec(root: string): (fleet: FleetDef) => LineCodec {
  return (fleet) => commandCodec(root, fleet, GANTRY_COMMANDS);
}
