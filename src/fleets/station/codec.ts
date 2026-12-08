import type { FleetDef } from '@hotmeshio/long-tail';

import type { LineCodec } from '../command-codec';
import { STATION_COMMANDS } from './commands';
import { specCodec } from './spec';

/** The stations' codec: the line spec's topics and messages, in the site's time zone. */
export function stationCodec(root: string, timezone: string): (fleet: FleetDef) => LineCodec {
  return (fleet) => specCodec({ root, fleet, timezone, commands: STATION_COMMANDS }) as LineCodec;
}
