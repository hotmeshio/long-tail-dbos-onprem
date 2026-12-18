import { stationMessage, type StationScope } from '../../src/fleets/spec';

export const EDGE_UUID = 'c709ebb8-f0d3-4313-a781-b455b29d5db0';
export const EVENTS_TOPIC = `line/v1/site-1/trimmer/eqp-host/${EDGE_UUID}/events`;
export const TELEMETRY_TOPIC = `line/v1/site-1/trimmer/eqp-host/${EDGE_UUID}/telemetry`;
export const COMMANDS_TOPIC = `line/v1/site-1/trimmer/host-eqp/${EDGE_UUID}/commands`;
export const EDGE_SCOPE: StationScope = { siteId: 'site-1', lineId: 'trimmer', machineId: EDGE_UUID, timezone: 'America/Chicago', stationId: 'trim-01' };

let n = 0;
/** One message from the trimmer, as the spec writes it, under a fresh id unless given one. */
export function fromEdge(name: string, fields: Record<string, unknown> = {}, messageId = `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`) {
  return stationMessage(name, EDGE_SCOPE, { messageId, at: new Date('2026-12-07T15:00:00.000Z') }, { carrier_id: 'PL-7', ...fields });
}
