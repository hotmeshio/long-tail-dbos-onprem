/**
 * The line spec's wire, as Long Tail's line protocol. Stations and the gantry speak it.
 *
 *   protocol.ts   message names, channels and field values
 *   envelope.ts   the envelope every message carries
 *   topics.ts     {root}/{site}/{line}/{host-eqp|eqp-host}/{machine}/{channel}
 *   decode.ts     a machine's events and telemetry → line events; each kind reads its own events
 *   encode.ts     a job and each receipt → the machine's commands
 *
 * Each event the spec receipts is confirmed by its own `event_receipt` once the site has saved it.
 */

import { Machines, type FleetDef, type MachineIdent } from '@hotmeshio/long-tail';

import type { FleetCommands } from '../../types/fleet-commands';
import { argsSchema } from '../command-codec';
import { specReader, type EventReader } from './decode';
import { encodeCommand, encodeReceipts, type SpecCommand, type WireMessage } from './encode';
import { SPEC_CHANNEL } from './protocol';
import { linesOf, specTopic, wireIdent } from './topics';

export * from './protocol';
export { localTs, siteMessage, stableMessageId, stationMessage, type SpecScope, type Stamp, type StationScope } from './envelope';
export { directionOf, linesOf, parseSpecTopic, specTopic, wireIdent } from './topics';
export { actionIdOf, commandMessage, encodeCommand, encodeReceipts, jobMessage, requestMessage, type SpecCommand, type WireMessage } from './encode';
export type { EventReader, LineOptions, LineWriter, SpecMessage } from './decode';

export interface SpecCodecOptions {
  root: string;
  fleet: FleetDef;
  timezone: string;
  commands: FleetCommands;
  /** What this kind of machine makes of its events. */
  events: EventReader;
  /** How this kind of machine is sent a command; a station's row op by default. */
  encode?: (ident: MachineIdent, command: SpecCommand) => WireMessage[];
}

export function specCodec({ root, fleet, timezone, commands, events, encode }: SpecCodecOptions): Machines.FleetCodec {
  const reader = specReader(root, fleet, events);
  const lines = linesOf(fleet);
  const onWire = (ident: MachineIdent) => wireIdent(lines, ident);
  return {
    root,
    channels: { events: [SPEC_CHANNEL.EVENTS, SPEC_CHANNEL.TELEMETRY], telemetry: [], commands: [SPEC_CHANNEL.COMMANDS] },
    // One machine's topic carries its line; every other topic takes any line
    topicFor: (scope, channel) => specTopic(root, { ...scope, lineId: scope.address ? lines.get(scope.address) : undefined }, channel),
    unitsPerDispatch: 1,
    // An alarm_uuid names one occurrence.
    alarmIds: Machines.ALARM_IDS.OCCURRENCE,
    controlOps: commands.controls.map(({ op }) => op as Machines.Op),
    rowOps: commands.own.map((command) => ({ op: command.op, args: argsSchema(command), reply: command.reply ?? false })),
    decode: (topic, payload, retained) => reader.decode(topic, payload, retained),
    encode: (ident, command) => (encode ? encode(onWire(ident), command) : encodeCommand(root, timezone, onWire(ident), command)),
    receipt: (ident, messageIds) => encodeReceipts(root, timezone, onWire(ident), messageIds, new Date(), reader.retryOf),
  };
}
