import { createHash } from 'node:crypto';

import { MESSAGE, SCHEMA_VERSION, SITE_PUBLISHER } from './protocol';

/** Where a message is from or to: the topic's site, line and machine, and the site's time zone. */
export interface SpecScope {
  siteId: string;
  lineId: string;
  /** The machine's UUID, as in its topic. */
  machineId: string;
  timezone: string;
}

/** What a machine adds to every message: its station, and who runs it on what. */
export interface StationScope extends SpecScope {
  stationId: string;
  operatorId?: string | null;
  shiftId?: string | null;
  recipeId?: string | null;
}

export interface Stamp {
  messageId: string;
  /** When it happened; null only for a Last Will. */
  at: Date | null;
  /** How many times this message was sent before: 0 first, unchanged by MQTT redelivery. */
  retry?: number;
  respondingTo?: string | null;
}

type Fields = Record<string, unknown>;

/** A UUID derived from its parts, so a message sent again keeps its id. */
export function stableMessageId(...parts: string[]): string {
  const h = createHash('sha1').update(parts.join('|')).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Minutes the zone is ahead of UTC at that moment. */
function offsetMinutes(at: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(at);
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const local = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second'));
  return Math.round((local - Math.floor(at.getTime() / 1000) * 1000) / 60_000);
}

/** The moment in the zone's local time with its offset: `2026-10-21T09:31:20.000-05:00`. */
export function localTs(at: Date, timezone: string): string {
  const offset = offsetMinutes(at, timezone);
  const shifted = new Date(at.getTime() + offset * 60_000).toISOString().slice(0, 23);
  const sign = offset < 0 ? '-' : '+';
  const abs = Math.abs(offset);
  return `${shifted}${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

function general(name: string, scope: SpecScope, stamp: Stamp, publisherId: string): Fields {
  return {
    message_name: name,
    schema_version: SCHEMA_VERSION,
    message_id: stamp.messageId,
    ts: stamp.at ? stamp.at.toISOString() : null,
    local_ts: stamp.at ? localTs(stamp.at, scope.timezone) : null,
    local_timezone: scope.timezone,
    site_id: scope.siteId,
    line_id: scope.lineId,
    machine_id: scope.machineId,
    publisher_id: publisherId,
    responding_to_uuid: stamp.respondingTo ?? null,
  };
}

const tail = (payload: Fields): Fields => ({ payload, metadata: {}, user_data: {} });

/** Every message counts its resends, except a receipt, which is never sent again. */
const retryOf = (name: string, stamp: Stamp): Fields => (name === MESSAGE.EVENT_RECEIPT ? {} : { retry: stamp.retry ?? 0 });

/** A message from the site to a machine. */
export function siteMessage(name: string, scope: SpecScope, stamp: Stamp, fields: Fields, payload: Fields = {}): Fields {
  return { ...general(name, scope, stamp, SITE_PUBLISHER), ...retryOf(name, stamp), ...fields, ...tail(payload) };
}

/** A message from a machine to the site. */
export function stationMessage(name: string, scope: StationScope, stamp: Stamp, fields: Fields, payload: Fields = {}): Fields {
  return {
    ...general(name, scope, stamp, scope.stationId),
    station_id: scope.stationId,
    operator_id: scope.operatorId ?? null,
    shift_id: scope.shiftId ?? null,
    recipe_id: scope.recipeId ?? null,
    ...retryOf(name, stamp),
    ...fields,
    ...tail(payload),
  };
}
