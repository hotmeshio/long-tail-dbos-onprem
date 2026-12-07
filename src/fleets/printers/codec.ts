import type { FleetDef } from '@hotmeshio/long-tail';

import type { LineCodec } from '../command-codec';
import { bambuCodec } from './bambu';
import { PRINTER_COMMANDS } from './commands';

/** The printers' codec: Bambu's own requests and reports, bridged from each printer's broker. */
export function printerCodec(root: string): (fleet: FleetDef) => LineCodec {
  return (fleet) => bambuCodec({ root, fleet, commands: PRINTER_COMMANDS }) as unknown as LineCodec;
}
