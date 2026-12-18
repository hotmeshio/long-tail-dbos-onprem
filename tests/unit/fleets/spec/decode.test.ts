import { Machines } from '@hotmeshio/long-tail';
import { describe, expect, it } from 'vitest';

import { MESSAGE, specCodec } from '../../../../src/fleets/spec';
import { specReader } from '../../../../src/fleets/spec/decode';
import { stationEvents } from '../../../../src/fleets/station/events';
import { STATION_COMMANDS } from '../../../../src/fleets/station/commands';
import { floorFleet } from '../../../helpers/station-harness';
import { EVENTS_TOPIC, TELEMETRY_TOPIC, fromEdge } from '../../../helpers/spec-messages';

const codec = specCodec({ root: 'line/v1', fleet: floorFleet('trimmer'), timezone: 'America/Chicago', commands: STATION_COMMANDS, events: stationEvents });
const decodeOne = (message: Record<string, unknown>, topic = EVENTS_TOPIC) => {
  const out = codec.decode(topic, JSON.stringify(message));
  expect(out).toHaveLength(1);
  return out[0];
};

describe('spec decode', () => {
  it('reads an alarm occurrence and its clear by alarm_uuid, at their levels, both receipted', () => {
    const fields = { alarm_uuid: 'a-1', alarm_code: 'STATION-FAULT', alarm_catalog_version: '1', severity: 'CRITICAL', message: 'Station fault', caused_stop: true };
    const raised = decodeOne(fromEdge(MESSAGE.ALARM_OCCURRED, { ...fields, active: true }));
    const cleared = decodeOne(fromEdge(MESSAGE.ALARM_CLEARED, { ...fields, active: false, triggered_ts: '2026-12-07T14:59:00.000Z', cleared_ts: '2026-12-07T15:00:00.000Z' }));
    expect(raised.parsed).toMatchObject({ kind: 'alarm', key: 'a-1' });
    expect(raised.body?.body).toMatchObject({ alarmId: 'a-1', code: 'STATION-FAULT', level: Machines.LEVEL.CRITICAL, active: true });
    expect(cleared.body?.body).toMatchObject({ active: false, raisedAt: '2026-12-07T14:59:00.000Z', clearedAt: '2026-12-07T15:00:00.000Z' });
    expect([raised.violations, cleared.violations]).toEqual([[], []]);
    expect([raised.receiptId, cleared.receiptId]).toEqual([expect.any(String), expect.any(String)]);
  });

  it('reads connection_status as presence, online or not', () => {
    const birth = decodeOne(fromEdge(MESSAGE.CONNECTION_STATUS, { connection_id: 'c-1', communication_state: 'ONLINE', status_reason: 'BIRTH' }), TELEMETRY_TOPIC);
    const will = decodeOne({ ...fromEdge(MESSAGE.CONNECTION_STATUS, { connection_id: 'c-1', communication_state: 'OFFLINE', status_reason: 'LWT' }), ts: null, prepared_at: '2026-12-07T14:00:00.000Z' }, TELEMETRY_TOPIC);
    expect(birth.parsed).toMatchObject({ kind: 'presence' });
    expect(birth.body?.body).toEqual({ online: true, sessionId: 'c-1', reason: 'BIRTH' });
    expect(will.body).toMatchObject({ at: '2026-12-07T14:00:00.000Z', body: { online: false, reason: 'LWT' } });
    expect(birth.receiptId).toBeUndefined();
  });

  it('reads nothing from another direction, an unknown machine, another line or a broken payload', () => {
    const scan = JSON.stringify(fromEdge(MESSAGE.PRODUCT_ENTRY_SCAN));
    expect(codec.decode(EVENTS_TOPIC.replace('eqp-host', 'host-eqp'), scan)).toEqual([]);
    expect(codec.decode(EVENTS_TOPIC.replace(/[0-9a-f-]{36}/, 'nobody'), scan)).toEqual([]);
    expect(codec.decode(EVENTS_TOPIC.replace('/line-01/', '/line-02/'), scan)).toEqual([]);
    expect(codec.decode(EVENTS_TOPIC, '{not json')).toEqual([]);
  });

  it('remembers the attempt each receipted event arrived as, once, for its receipt', () => {
    const reader = specReader('line/v1', floorFleet('trimmer'), stationEvents);
    const scan = fromEdge(MESSAGE.PRODUCT_ENTRY_SCAN, { carrier_id: 'PL-1', scan_data: 'PL-1', scan_status: 'READ', retry: 2 });
    reader.decode(EVENTS_TOPIC, JSON.stringify(scan));
    expect(reader.retryOf(String(scan.message_id))).toBe(2);
    expect(reader.retryOf(String(scan.message_id))).toBe(0);
  });

  it('writes each receipt with the attempt of the event it confirms', () => {
    const scan = fromEdge(MESSAGE.PRODUCT_ENTRY_SCAN, { carrier_id: 'PL-1', scan_data: 'PL-1', scan_status: 'READ', retry: 1 });
    codec.decode(EVENTS_TOPIC, JSON.stringify(scan));
    const ident = Machines.identOf(floorFleet('trimmer'), 'trim-01');
    const [receipt] = codec.receipt!(ident, [String(scan.message_id)]);
    expect(JSON.parse(receipt.payload)).toMatchObject({ message_name: MESSAGE.EVENT_RECEIPT, responding_to_uuid: scan.message_id, retry_attempt_no: 1 });
  });
});
