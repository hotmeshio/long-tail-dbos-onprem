/**
 * The printers' codec: how a fleet of Bambu printers speaks to Long Tail.
 * Ported from long-tail-mqtt-printer (src/printer/codec), the public tutorial
 * that drives a P1S end to end.
 *
 *   requests.ts   a gateway command → the printer's request
 *   reports.ts    the printer's report → line events
 *   protocol.ts   the printer's own vocabulary
 *   catalog.ts    what its error codes mean to a person
 *   state.ts      the one merged report kept per printer
 *   connector.ts  each printer's broker, bridged onto the site's
 *
 * The printer hosts its own broker (`device/<serial>/request|report`). The
 * connector carries both to the site broker under `{root}/{site}/{fleet}/{address}/`,
 * and keeps `.../bridge` (1 or 0): whether the printer is reachable.
 */

import { Machines, type FleetDef } from '@hotmeshio/long-tail';

import type { FleetCommands } from '../../../types/fleet-commands';
import { argsSchema } from '../../command-codec';
import { BAMBU_CHANNEL, BRIDGE_UP } from './protocol';
import { PROGRESS_DETAIL, reportReader } from './reports';
import { encodeRequest } from './requests';
import { PrinterStates } from './state';

export { BAMBU_CHANNEL, PRINTER_COMMAND, PRINT_STATE, errorCode } from './protocol';
export { PRINT_ERROR_ALARM } from './reports';

type Inspection = Machines.Inspection;
type FleetCodec = Machines.FleetCodec;

/** How many recent messages the codec remembers, so a redelivered message decodes to the same events. */
const SEEN_LIMIT = 500;

export interface BambuCodecOptions {
  root: string;
  fleet: FleetDef;
  /** The commands the fleet offers beside the print job. */
  commands: FleetCommands;
  /** The printers whose brokers the fleet's leader bridges onto the site. */
  bridged?: readonly Machines.BridgedDevice[];
}

export function bambuCodec({ root, fleet, commands, bridged }: BambuCodecOptions): FleetCodec {
  const rootLevels = root.split('/').length;
  const stations = new Map(fleet.machines.map((m) => [m.address ?? m.machineId, m.machineId]));
  const printers = new PrinterStates();
  const reports = reportReader(root);
  const seen = new Map<string, Inspection[]>();

  /** `{root}/{site}/{fleet}/{address}/{channel}`: which printer, and which of its channels. */
  function decodeFresh(topic: string, payload: string): Inspection[] {
    const levels = topic.split('/');
    if (levels.length !== rootLevels + 4 || levels.slice(0, rootLevels).join('/') !== root) return [];
    const [siteId, fleetId, address, channel] = levels.slice(rootLevels);
    const machineId = stations.get(address);
    if (!machineId || siteId !== fleet.siteId || fleetId !== fleet.fleetId) return [];
    const ident = Machines.identOf(fleet, machineId);
    if (channel === BAMBU_CHANNEL.BRIDGE) return reports.presence(ident, payload.trim() === BRIDGE_UP, payload.trim());
    if (channel === BAMBU_CHANNEL.REPORT) return reports.report(ident, printers.of(address), payload);
    return [];
  }

  return {
    root,
    channels: { events: [BAMBU_CHANNEL.REPORT, BAMBU_CHANNEL.BRIDGE], telemetry: [], commands: [BAMBU_CHANNEL.REQUEST] },
    topicFor: (scope, channel) => `${root}/${scope.siteId ?? '+'}/${scope.lineId ?? '+'}/${scope.address ?? '+'}/${channel}`,
    unitsPerDispatch: 1,
    // A printer keeps no retained state on the broker: ask each for a full report on taking the fleet.
    snapshotOnStart: true,
    // A gantry need empties the printer, so a finished print hands its unit to no machine handoff.
    finishedHandsOff: false,
    vocabulary: { progress: [...PROGRESS_DETAIL] },
    ...(bridged?.length ? { bridged } : {}),
    controlOps: commands.controls.map(({ op }) => op as Machines.Op),
    rowOps: commands.own.map((command) => ({ op: command.op, args: argsSchema(command) })),
    decode(topic, payload) {
      const key = `${topic}\n${payload}`;
      const known = seen.get(key);
      if (known) return known;
      const out = decodeFresh(topic, payload);
      seen.set(key, out);
      if (seen.size > SEEN_LIMIT) seen.delete(seen.keys().next().value!);
      return out;
    },
    encode(ident, command) {
      return encodeRequest(root, ident, command, printers.of(ident.address ?? ident.machineId));
    },
  };
}
