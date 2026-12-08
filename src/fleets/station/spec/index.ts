/**
 * The stations' codec: the line spec's wire, as Long Tail's line protocol.
 *
 *   protocol.ts   message names, channels and field values
 *   envelope.ts   the envelope every message carries
 *   topics.ts     {root}/{site}/{line}/{host-eqp|eqp-host}/{machine}/{channel}
 *   decode.ts     a station's events and telemetry → line events
 *   encode.ts     the job and each receipt → the station's commands
 *
 * A carrier's entry scan asks the site for a job. Every report after it is a
 * notice kept on the carrier's need. Each event the spec receipts is confirmed
 * by its own `event_receipt` once the site has saved it.
 */

import { Machines, type FleetDef } from '@hotmeshio/long-tail';

import type { FleetCommands } from '../../../types/fleet-commands';
import { argsSchema } from '../../command-codec';
import { specReader } from './decode';
import { encodeCommand, encodeReceipts } from './encode';
import { SPEC_CHANNEL } from './protocol';
import { specTopic } from './topics';

export * from './protocol';
export { localTs, siteMessage, stableMessageId, stationMessage, type SpecScope, type Stamp, type StationScope } from './envelope';
export { directionOf, parseSpecTopic, specTopic } from './topics';

export interface SpecCodecOptions {
  root: string;
  fleet: FleetDef;
  timezone: string;
  commands: FleetCommands;
}

export function specCodec({ root, fleet, timezone, commands }: SpecCodecOptions): Machines.FleetCodec {
  const reader = specReader(root, fleet);
  return {
    root,
    channels: { events: [SPEC_CHANNEL.EVENTS, SPEC_CHANNEL.TELEMETRY], telemetry: [], commands: [SPEC_CHANNEL.COMMANDS] },
    topicFor: (scope, channel) => specTopic(root, scope, channel),
    unitsPerDispatch: 1,
    // An alarm_uuid names one occurrence.
    alarmIds: Machines.ALARM_IDS.OCCURRENCE,
    controlOps: commands.controls.map(({ op }) => op as Machines.Op),
    rowOps: commands.own.map((command) => ({ op: command.op, args: argsSchema(command), reply: false })),
    decode: (topic, payload, retained) => reader.decode(topic, payload, retained),
    encode: (ident, command) => encodeCommand(root, timezone, ident, command),
    receipt: (ident, messageIds) => encodeReceipts(root, timezone, ident, messageIds),
  };
}
