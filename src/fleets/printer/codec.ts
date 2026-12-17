import type { FleetDef } from '@hotmeshio/long-tail';

import type { LineCodec } from '../command-codec';
import { bambuCodec } from './bambu';
import { bridgedPrinters } from './bambu/connector';
import { PRINTER_COMMANDS } from './commands';

/** The printers' codec: Bambu's own requests and reports, bridged from each printer's broker. Made again as printers join and leave. */
export function printerCodec(root: string): (fleet: FleetDef) => LineCodec {
  return (fleet) => bambuCodec({ root, fleet, commands: PRINTER_COMMANDS, bridged: bridgedPrinters(root, fleet) }) as unknown as LineCodec;
}
