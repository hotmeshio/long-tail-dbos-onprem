import type { FleetDef, MachineIdent } from '@hotmeshio/long-tail';

import { LINE_DEFAULT } from '../../modules/constants';
import { DIRECTION, SPEC_CHANNEL, type Direction } from './protocol';

/** One machine channel's place: `{root}/{site}/{line}/{direction}/{machine}/{channel}`, the line being the production line the machine works on. */
export interface SpecTopic {
  siteId: string;
  lineId: string;
  direction: string;
  address: string;
  channel: string;
}

/** Commands go to a machine; events and telemetry come from it. */
export function directionOf(channel: string): Direction {
  return channel === SPEC_CHANNEL.COMMANDS ? DIRECTION.TO_MACHINE : DIRECTION.TO_SITE;
}

/** The topic of one channel; a level left out is a single-level wildcard. */
export function specTopic(root: string, scope: { siteId?: string; lineId?: string; address?: string }, channel: string): string {
  return `${root}/${scope.siteId ?? '+'}/${scope.lineId ?? '+'}/${directionOf(channel)}/${scope.address ?? '+'}/${channel}`;
}

/** Each machine's production line, by its address on the wire. */
export const linesOf = (fleet: FleetDef): Map<string, string> =>
  new Map(fleet.machines.map((m) => [m.address ?? m.machineId, m.line ?? LINE_DEFAULT]));

/** The machine as the wire names it: its production line in the line slot, where the gateway puts its fleet. */
export const wireIdent = (lines: Map<string, string>, ident: MachineIdent): MachineIdent =>
  ({ ...ident, lineId: lines.get(ident.address ?? ident.machineId) ?? LINE_DEFAULT });

/** The levels of a spec topic under `root`; null for any other topic. */
export function parseSpecTopic(root: string, topic: string): SpecTopic | null {
  const rootLevels = root.split('/').length;
  const levels = topic.split('/');
  if (levels.length !== rootLevels + 5 || levels.slice(0, rootLevels).join('/') !== root) return null;
  const [siteId, lineId, direction, address, channel] = levels.slice(rootLevels);
  return { siteId, lineId, direction, address, channel };
}
