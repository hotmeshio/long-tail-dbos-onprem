import { Machines } from '@hotmeshio/long-tail';
import { describe, expect, it } from 'vitest';

import { MESSAGE, specCodec } from '../../../../../src/fleets/station/spec';
import { STATION_COMMANDS } from '../../../../../src/fleets/station/commands';
import { WORKFLOW } from '../../../../../src/modules/constants';
import { floorFleet } from '../../../../helpers/station-harness';
import { EVENTS_TOPIC, TELEMETRY_TOPIC, fromEdge } from '../../../../helpers/spec-messages';

const codec = specCodec({ root: 'line/v1', fleet: floorFleet('line-01'), timezone: 'America/Chicago', commands: STATION_COMMANDS });
const decodeOne = (message: Record<string, unknown>, topic = EVENTS_TOPIC) => {
  const out = codec.decode(topic, JSON.stringify(message));
  expect(out).toHaveLength(1);
  return out[0];
};

describe('spec decode', () => {
  it('reads an entry scan as a request for a job, under the scan\'s own id, to be receipted', () => {
    const scan = fromEdge(MESSAGE.PRODUCT_ENTRY_SCAN, { scan_data: 'PL-7', scan_status: 'READ' });
    const seen = decodeOne(scan);
    expect(seen.parsed).toMatchObject({ kind: 'report', key: MESSAGE.PRODUCT_ENTRY_SCAN, ident: { machineId: 'edge-01', lineId: 'line-01' } });
    expect(seen.answer).toEqual({ op: MESSAGE.PROCESS_JOB_CREATE, ref: scan.message_id, workflow: { type: WORKFLOW.PLATE_IN } });
    expect(seen.receiptId).toBe(scan.message_id);
    expect(seen.body?.id).toBe(scan.message_id);
    expect(seen.body?.body).toEqual(scan);
  });

  it('keeps the ack and the start on the need, and receipts the start alone', () => {
    const ack = decodeOne(fromEdge(MESSAGE.PROCESS_JOB_CREATE_ACK, { result: 'ACCEPTED' }));
    const start = decodeOne(fromEdge(MESSAGE.PROCESS_START));
    expect(ack.notice).toMatchObject({ kind: MESSAGE.PROCESS_JOB_CREATE_ACK, workflow: { type: WORKFLOW.PLATE_NOTE } });
    expect(ack.receiptId).toBeUndefined();
    expect(start.notice).toMatchObject({ kind: MESSAGE.PROCESS_START, workflow: { type: WORKFLOW.PLATE_NOTE } });
    expect(start.receiptId).toEqual(expect.any(String));
  });

  it('settles the need on the end, the exit or a refused job', () => {
    for (const name of [MESSAGE.PROCESS_END, MESSAGE.PRODUCT_EXIT]) {
      const seen = decodeOne(fromEdge(name));
      expect(seen.notice).toMatchObject({ kind: name, workflow: { type: WORKFLOW.PLATE_OUT } });
      expect(seen.receiptId).toEqual(expect.any(String));
    }
    expect(decodeOne(fromEdge(MESSAGE.PROCESS_JOB_CREATE_ACK, { result: 'REJECTED' })).notice).toMatchObject({ workflow: { type: WORKFLOW.PLATE_OUT } });
  });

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
    expect(codec.decode(EVENTS_TOPIC.replace('line-01', 'line-02'), scan)).toEqual([]);
    expect(codec.decode(EVENTS_TOPIC, '{not json')).toEqual([]);
  });
});
