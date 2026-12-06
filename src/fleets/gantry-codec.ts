import { Machines, type FleetDef } from '@hotmeshio/long-tail';

import { GANTRY_OP } from '../modules/constants';

type LineCodec = ReturnType<typeof Machines.genericCodec>;

/** The gantry's codec: the generic wire, plus the plate moves a row may ask for. */
export function gantryCodec(root: string): (fleet: FleetDef) => LineCodec {
  return (fleet) => Machines.genericCodec({ root, line: fleet, rowOps: Object.values(GANTRY_OP).map((op) => ({ op })) });
}
