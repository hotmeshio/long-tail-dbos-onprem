import { Machines, type FleetDef } from '@hotmeshio/long-tail';

import type { FleetCommand, FleetCommands } from '../types/fleet-commands';

export type LineCodec = ReturnType<typeof Machines.genericCodec>;

/** A command's args as the JSON schema a row op declares. */
export const argsSchema = ({ does, args = {}, required = [] }: FleetCommand): Record<string, unknown> =>
  ({ type: 'object', description: does, properties: args, required: [...required] });

/** The generic wire, offering exactly the commands a family declares. */
export function commandCodec(root: string, fleet: FleetDef, commands: FleetCommands): LineCodec {
  const base = Machines.genericCodec({ root, line: fleet, rowOps: commands.own.map((command) => ({ op: command.op, args: argsSchema(command) })) });
  return Object.create(base, { controlOps: { value: commands.controls.map(({ op }) => op), enumerable: true } });
}
