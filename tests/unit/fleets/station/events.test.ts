import { describe, expect, it } from 'vitest';

import { MESSAGE, specCodec } from '../../../../src/fleets/spec';
import { STATION_COMMANDS } from '../../../../src/fleets/station/commands';
import { stationEvents } from '../../../../src/fleets/station/events';
import { HANDLER, WORKFLOW } from '../../../../src/modules/constants';
import { floorFleet } from '../../../helpers/station-harness';
import { EVENTS_TOPIC, fromEdge } from '../../../helpers/spec-messages';

const codec = specCodec({ root: 'line/v1', fleet: floorFleet('trimmer'), timezone: 'America/Chicago', commands: STATION_COMMANDS, events: stationEvents });
const decodeOne = (message: Record<string, unknown>) => {
  const out = codec.decode(EVENTS_TOPIC, JSON.stringify(message));
  expect(out).toHaveLength(1);
  return out[0];
};

describe('stationEvents', () => {
  it('reads an entry scan as a request for a job, under the scan\'s own id, to be receipted', () => {
    const scan = fromEdge(MESSAGE.PRODUCT_ENTRY_SCAN, { scan_data: 'PL-7', scan_status: 'READ' });
    const seen = decodeOne(scan);
    expect(seen.parsed).toMatchObject({ kind: 'report', key: MESSAGE.PRODUCT_ENTRY_SCAN, ident: { machineId: 'trim-01', lineId: 'trimmer' } });
    expect(seen.answer).toEqual({ op: MESSAGE.PROCESS_JOB_CREATE, ref: scan.message_id, workflow: { type: WORKFLOW.PLATE_IN }, handle: HANDLER.PLATE_IN });
    expect(seen.receiptId).toBe(scan.message_id);
    expect(seen.body?.id).toBe(scan.message_id);
    expect(seen.body?.body).toEqual(scan);
  });

  it('keeps a missed read on the line and asks for no job', () => {
    const seen = decodeOne(fromEdge(MESSAGE.PRODUCT_ENTRY_SCAN, { carrier_id: null, scan_data: '', scan_status: 'NO_READ' }));
    expect(seen.parsed).toMatchObject({ kind: 'report', key: MESSAGE.PRODUCT_ENTRY_SCAN });
    expect(seen.answer).toBeUndefined();
    expect(seen.notice).toBeUndefined();
  });

  it('keeps an accepted ack and the start on the line with no row, and receipts the start alone', () => {
    const ack = decodeOne(fromEdge(MESSAGE.PROCESS_JOB_CREATE_ACK, { result: 'ACCEPTED' }));
    const start = decodeOne(fromEdge(MESSAGE.PROCESS_START));
    expect(ack.notice).toBeUndefined();
    expect(ack.answer).toBeUndefined();
    expect(ack.receiptId).toBeUndefined();
    expect(start.notice).toBeUndefined();
    expect(start.receiptId).toEqual(expect.any(String));
  });

  it('settles the need on the end, the exit or a refused job', () => {
    for (const name of [MESSAGE.PROCESS_END, MESSAGE.PRODUCT_EXIT]) {
      const seen = decodeOne(fromEdge(name));
      expect(seen.notice).toMatchObject({ kind: name, workflow: { type: WORKFLOW.PLATE_OUT }, handle: HANDLER.PLATE_OUT });
      expect(seen.receiptId).toEqual(expect.any(String));
    }
    expect(decodeOne(fromEdge(MESSAGE.PROCESS_JOB_CREATE_ACK, { result: 'REJECTED' })).notice).toMatchObject({ workflow: { type: WORKFLOW.PLATE_OUT } });
  });

  it('asks the site about a liner scanned into a bay, whose answer stands in for its receipt', () => {
    const load = fromEdge(MESSAGE.INPUT_MATERIAL_RECEIVED, { carrier_id: 'L17', location_id: 'G1' });
    const seen = decodeOne(load);
    expect(seen.answer).toEqual({ op: MESSAGE.INPUT_MATERIAL_RECEIVED_ACK, ref: load.message_id, workflow: { type: WORKFLOW.MATERIAL_IN }, handle: HANDLER.MATERIAL_IN });
    expect(seen.receiptId).toBeUndefined();
  });

  it('clears the bay a liner was taken out of, receipted', () => {
    const seen = decodeOne(fromEdge(MESSAGE.INPUT_MATERIAL_REMOVED, { carrier_id: 'L17', location_id: 'G1' }));
    expect(seen.notice).toMatchObject({ kind: MESSAGE.INPUT_MATERIAL_REMOVED, workflow: { type: WORKFLOW.MATERIAL_OUT }, handle: HANDLER.MATERIAL_OUT });
    expect(seen.receiptId).toEqual(expect.any(String));
  });

});
