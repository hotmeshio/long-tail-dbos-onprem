import { Machines } from '@hotmeshio/long-tail';
import { describe, expect, it } from 'vitest';

import { routeReport, stationCodec } from '../../../../src/fleets/stations/codec';
import { STATION_MESSAGE, STATION_RECEIPT_CHANNEL, STATION_STATUS, WORKFLOW } from '../../../../src/modules/constants';
import { rowOpNames } from '../../../helpers/row-ops';

type Inspection = Parameters<typeof routeReport>[0];
const REF = 'PLT-7';
const MESSAGE_ID = 'msg-1';

const inspection = (kind: string, key: string, body?: Record<string, unknown>): Inspection =>
  ({ topic: `site-1/stations/edge-01/${key}`, parsed: { kind, key }, body: { v: '1', id: MESSAGE_ID, at: '2026-12-07T00:00:00.000Z', body } }) as unknown as Inspection;
const report = (key: string, body?: Record<string, unknown>) => inspection('report', key, body);
const eventOf = (seen: Inspection) => seen.body?.body;

describe('routeReport', () => {
  it('answers an entry scan with a job under the scan ref, through the workflow that takes a plate in', () => {
    const routed = routeReport(report(STATION_MESSAGE.ENTRY_SCAN, { ref: REF }));
    expect(routed.answer).toEqual({ op: STATION_MESSAGE.JOB_CREATE, ref: REF, workflow: { type: WORKFLOW.PLATE_IN } });
    expect(routed.notice).toBeUndefined();
  });

  it('names each report in the event the workflow reads, keeping its fields', () => {
    const routed = routeReport(report(STATION_MESSAGE.PROCESS_START, { ref: REF, carrier_id: 'PL-1' }));
    expect(eventOf(routed)).toEqual({ message_name: STATION_MESSAGE.PROCESS_START, ref: REF, carrier_id: 'PL-1' });
  });

  it('asks a receipt for each report under its envelope id', () => {
    expect(routeReport(report(STATION_MESSAGE.ENTRY_SCAN, { ref: REF })).receiptId).toBe(MESSAGE_ID);
    expect(routeReport(report('anything_else', {})).receiptId).toBe(MESSAGE_ID);
  });

  it.each([STATION_MESSAGE.PROCESS_END, STATION_MESSAGE.PRODUCT_EXIT])('turns a %s into a notice for the workflow that takes a plate out', (key) => {
    expect(routeReport(report(key, { ref: REF })).notice).toEqual({ kind: key, workflow: { type: WORKFLOW.PLATE_OUT } });
  });

  it('turns a refused job into the same notice', () => {
    const refused = report(STATION_MESSAGE.JOB_CREATE_ACK, { ref: REF, result: STATION_STATUS.REJECTED });
    expect(routeReport(refused).notice).toEqual({ kind: STATION_MESSAGE.JOB_CREATE_ACK, workflow: { type: WORKFLOW.PLATE_OUT } });
  });

  it('turns an accepted job and a start into notices kept on the plate need', () => {
    const accepted = report(STATION_MESSAGE.JOB_CREATE_ACK, { ref: REF, result: STATION_STATUS.ACCEPTED });
    expect(routeReport(accepted).notice).toEqual({ kind: STATION_MESSAGE.JOB_CREATE_ACK, workflow: { type: WORKFLOW.PLATE_NOTE } });
    expect(routeReport(report(STATION_MESSAGE.PROCESS_START, {})).notice).toEqual({ kind: STATION_MESSAGE.PROCESS_START, workflow: { type: WORKFLOW.PLATE_NOTE } });
  });

  it('leaves a report it has no use for without an answer or a notice', () => {
    const routed = routeReport(report('anything_else', { ref: REF }));
    expect(routed.answer).toBeUndefined();
    expect(routed.notice).toBeUndefined();
  });

  it('passes through a message that is no report, or has no envelope', () => {
    const state = inspection('state', STATION_MESSAGE.ENTRY_SCAN, { ref: REF });
    expect(routeReport(state)).toBe(state);
    const bare = { topic: 't', parsed: { kind: 'report', key: STATION_MESSAGE.ENTRY_SCAN }, body: null } as unknown as Inspection;
    expect(routeReport(bare)).toBe(bare);
  });

  it('passes through a message the wire could not parse', () => {
    const unparsed = { topic: 'site-1/unknown' } as unknown as Inspection;
    expect(routeReport(unparsed)).toBe(unparsed);
  });

  it('leaves the ref empty when the scan has none, or one that is no string', () => {
    expect(routeReport(report(STATION_MESSAGE.ENTRY_SCAN)).answer?.ref).toBeUndefined();
    expect(routeReport(report(STATION_MESSAGE.ENTRY_SCAN, { ref: 7 })).answer?.ref).toBeUndefined();
  });
});

describe('stationCodec', () => {
  const fleet = { siteId: 'site-1', fleetId: 'stations', machines: [] };
  const codec = stationCodec('line/v1')(fleet);

  it('declares the commands a station takes: the call for a plate, and the job that answers a scan', () => {
    expect(rowOpNames(codec)).toEqual([STATION_MESSAGE.ENTRY_CALL, STATION_MESSAGE.JOB_CREATE]);
    expect(codec.controlOps).toEqual([]);
  });

  it('routes the reports it decodes', () => {
    const topic = 'line/v1/site-1/stations/edge-01/report/product_entry_scan';
    const payload = JSON.stringify({ v: '1', id: MESSAGE_ID, at: '2026-12-07T00:00:00.000Z', source: { site: 'site-1', line: 'stations', machine: 'edge-01' }, body: { ref: REF } });
    const decoded = codec.decode(topic, payload, false);
    expect(decoded.map((seen) => seen.answer?.op).filter(Boolean)).toEqual([STATION_MESSAGE.JOB_CREATE]);
    expect(decoded[0].answer?.ref).toBe(REF);
  });

  it('confirms reports with one event_receipt on the station command channel', () => {
    const ident = Machines.identOf(fleet, 'edge-01');
    const [wire, ...rest] = codec.receipt!(ident, ['a', 'b']);
    expect(rest).toEqual([]);
    expect(wire.topic).toBe(Machines.machineTopic('line/v1', ident, STATION_RECEIPT_CHANNEL));
    expect(JSON.parse(wire.payload).body).toEqual({ message_name: STATION_MESSAGE.EVENT_RECEIPT, message_ids: ['a', 'b'] });
  });
});
