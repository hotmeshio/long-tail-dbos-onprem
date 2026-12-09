import type { FleetDef } from '@hotmeshio/long-tail';

import type { LineCodec } from '../command-codec';
import { specCodec } from '../spec';
import { GANTRY_COMMANDS } from './commands';
import { SentMoves, encodeMove } from './encode';
import { gantryEvents } from './events';

/**
 * The gantry's codec: the line spec, one action at a time. Each action is a
 * handoff the gateway sends as `process_job_create` once the gantry says
 * `ready_for_work`; the gantry's reports end the handoff.
 */
export function gantryCodec(root: string, timezone: string): (fleet: FleetDef) => LineCodec {
  return (fleet) => {
    const sent = new SentMoves();
    return specCodec({
      root, fleet, timezone, commands: GANTRY_COMMANDS,
      events: gantryEvents(sent),
      encode: (ident, command) => encodeMove(root, timezone, ident, command, sent),
    }) as LineCodec;
  };
}
