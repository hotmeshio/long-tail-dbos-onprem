import type { FleetDef } from '@hotmeshio/long-tail';

import { commandCodec, type LineCodec } from '../command-codec';
import { PRINTER_COMMANDS } from './commands';

/** The printers' codec: the generic wire, with the commands a P1S takes. */
export function printerCodec(root: string): (fleet: FleetDef) => LineCodec {
  return (fleet) => commandCodec(root, fleet, PRINTER_COMMANDS);
}
