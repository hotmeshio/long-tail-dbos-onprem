import { Machines } from '@hotmeshio/long-tail';
import { describe, expect, it } from 'vitest';

import { gantryCodec } from '../../../../src/fleets/gantry/codec';
import { ACTION_TYPE, SentMoves } from '../../../../src/fleets/gantry/encode';
import { gantryEvents } from '../../../../src/fleets/gantry/events';
import { ACK_RESULT, MESSAGE, PLACE_RESULT, SCAN_STATUS, specCodec, stationMessage, type StationScope } from '../../../../src/fleets/spec';
import { GANTRY_COMMANDS } from '../../../../src/fleets/gantry/commands';
import { GANTRY_ALARM, GANTRY_STAGE, HANDLER, WORKFLOW } from '../../../../src/modules/constants';
import { GANTRY_UUID } from '../../../../src/floor/tutorial-floor';
import { floorFleet } from '../../../helpers/station-harness';

const { JOB_EVENT, JOB_RESULT, REPLY_STATUS } = Machines;
const TOPIC = `line/v1/site-1/line-01/eqp-host/${GANTRY_UUID}/events`;
const SCOPE: StationScope = { siteId: 'site-1', lineId: 'line-01', machineId: GANTRY_UUID, timezone: 'America/Chicago', stationId: GANTRY_UUID };
const ACTION = '5b0c2a91-6f3e-5d11-8a2b-0c9d8e7f6a51';
const PRINTER = { printer_id: '0d1e2f3a-4b5c-5d6e-8f70-8192a3b4c5d6', printer_location: 'line-01-P02' };

let n = 0;
/** One message from the gantry about action ACTION, as the spec writes it. */
function fromGantry(name: string, fields: Record<string, unknown> = {}, respondingTo: string | null = null) {
  const messageId = `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  return stationMessage(name, SCOPE, { messageId, at: new Date('2026-12-09T15:00:00.000Z'), respondingTo }, { action_id: ACTION, ...PRINTER, ...fields });
}

const sentCodec = () => {
  const sent = new SentMoves();
  sent.note(ACTION, 'cmd-1');
  sent.note('m-job', 'cmd-9');
  return specCodec({ root: 'line/v1', fleet: floorFleet('gantry'), timezone: 'UTC', commands: GANTRY_COMMANDS, events: gantryEvents(sent) });
};
const codec = sentCodec();
const decode = (message: Record<string, unknown>, using = codec) => using.decode(TOPIC, JSON.stringify(message));
const bodies = (out: ReturnType<typeof decode>) => out.map((seen) => ({ channel: seen.parsed?.kind, body: seen.body?.body as Record<string, any> }));

describe('gantryEvents', () => {
  it('reads an accepted ack as the command accepted, found by its action_id, with no receipt', () => {
    const [reply] = decode(fromGantry(MESSAGE.SCHEDULE_GANTRY_ACK, { result: ACK_RESULT.ACCEPTED, reason_code: null, carrier_id: 'PL-7' }));
    expect(reply.parsed).toMatchObject({ kind: 'reply' });
    expect(reply.body?.body).toEqual({ cmdId: 'cmd-1', status: REPLY_STATUS.ACCEPTED, reason: '' });
    expect(reply.receiptId).toBeUndefined();
  });

  it('finds the command of an ack by the message it answers when the action is unknown', () => {
    const [reply] = decode(fromGantry(MESSAGE.SCHEDULE_GANTRY_ACK, { action_id: 'other', result: ACK_RESULT.ACCEPTED }, 'm-job'));
    expect(reply.body?.body).toMatchObject({ cmdId: 'cmd-9' });
  });

  it('reads a rejected ack as the command refused and the action withdrawn, each under its own id', () => {
    const out = decode(fromGantry(MESSAGE.SCHEDULE_GANTRY_ACK, { result: ACK_RESULT.REJECTED, reason_code: 'PRINTER_UNAVAILABLE' }));
    expect(bodies(out)).toEqual([
      { channel: 'reply', body: { cmdId: 'cmd-1', status: REPLY_STATUS.REFUSED, reason: 'PRINTER_UNAVAILABLE' } },
      { channel: 'job', body: expect.objectContaining({ event: JOB_EVENT.WITHDRAWN, jobId: ACTION, reason: 'PRINTER_UNAVAILABLE' }) },
    ]);
    expect(out[0].body?.id).not.toBe(out[1].body?.id);
  });

  it('reads an unload as the plate taken off into the nest, the action arrived, and the nest record told, receipted once', () => {
    const unload = fromGantry(MESSAGE.PRODUCT_UNLOAD, { process_job_id: 'twin-p1s-02-3-printing~A-1042-1', carrier_id: 'PL-7', action_type: ACTION_TYPE.SWAP });
    const out = decode(unload);
    expect(bodies(out)).toEqual([
      { channel: 'job', body: expect.objectContaining({ event: JOB_EVENT.STARTED, jobId: ACTION, carrierId: 'PL-7' }) },
      { channel: 'job', body: expect.objectContaining({ event: JOB_EVENT.ARRIVED, jobId: ACTION, carrierId: 'PL-7', result: JOB_RESULT.OK, detail: { swap: true } }) },
      { channel: 'report', body: expect.objectContaining({ message_name: MESSAGE.PRODUCT_UNLOAD, carrier_id: 'PL-7' }) },
    ]);
    expect(out[2].notice).toMatchObject({ workflow: { type: WORKFLOW.GANTRY_UNLOAD }, handle: HANDLER.GANTRY_UNLOAD });
    expect(out.map((seen) => seen.receiptId).filter(Boolean)).toEqual([unload.message_id]);
  });

  it('ends an unload that left the bed bare at its product_unload, with the stage bare', () => {
    const out = decode(fromGantry(MESSAGE.PRODUCT_UNLOAD, { carrier_id: 'PL-7', action_type: ACTION_TYPE.UNLOAD }));
    expect(out[1].body?.body).toMatchObject({ event: JOB_EVENT.ARRIVED, detail: { swap: false } });
    expect(out[3].body?.body).toMatchObject({ event: JOB_EVENT.PROGRESS, jobId: ACTION, stage: GANTRY_STAGE.BARE, carrierId: null });
  });

  it('ends a swap at its product_placed: the plate seated and read, and the plate it took off, receipted', () => {
    const placed = fromGantry(MESSAGE.PRODUCT_PLACED, {
      action_type: ACTION_TYPE.SWAP, carrier_id: 'PL-NEW', unloaded_carrier_id: 'PL-7', scan_data: 'PL-NEW', scan_status: SCAN_STATUS.READ, result: PLACE_RESULT.PASS, reason_code: null,
    });
    const [stage] = decode(placed);
    expect(stage.body?.body).toMatchObject({
      event: JOB_EVENT.PROGRESS, jobId: ACTION, stage: GANTRY_STAGE.PLACED, carrierId: 'PL-NEW',
      detail: { unloadedCarrierId: 'PL-7', result: PLACE_RESULT.PASS, reasonCode: null, scanStatus: SCAN_STATUS.READ },
    });
    expect(stage.receiptId).toBe(placed.message_id);
    const [missed] = decode(fromGantry(MESSAGE.PRODUCT_PLACED, { carrier_id: 'PL-X', scan_status: SCAN_STATUS.NO_READ, result: PLACE_RESULT.FAIL, reason_code: 'NO_READ' }));
    expect(missed.body?.body).toMatchObject({ stage: GANTRY_STAGE.PLACED, carrierId: null, detail: { result: PLACE_RESULT.FAIL, reasonCode: 'NO_READ' } });
  });

  it("closes a load at its product_placed, naming no plate on the arrival, and never a swap's", () => {
    const sent = new SentMoves();
    sent.noteLoad(ACTION);
    const loads = specCodec({ root: 'line/v1', fleet: floorFleet('gantry'), timezone: 'UTC', commands: GANTRY_COMMANDS, events: gantryEvents(sent) });
    const placed = fromGantry(MESSAGE.PRODUCT_PLACED, { action_type: ACTION_TYPE.LOAD, carrier_id: 'PL-NEW', scan_status: SCAN_STATUS.READ, result: PLACE_RESULT.PASS });
    expect(bodies(decode(placed, loads))).toEqual([
      { channel: 'job', body: expect.objectContaining({ event: JOB_EVENT.PROGRESS, stage: GANTRY_STAGE.PLACED, carrierId: 'PL-NEW' }) },
      { channel: 'job', body: expect.objectContaining({ event: JOB_EVENT.ARRIVED, jobId: ACTION, unitId: ACTION, carrierId: null, result: JOB_RESULT.OK }) },
    ]);
    expect(decode(placed)).toHaveLength(1);
  });

  it('keeps a placement product_entry_scan from an older gantry as a report only', () => {
    const [seen] = decode(fromGantry(MESSAGE.PRODUCT_ENTRY_SCAN, { carrier_id: 'PL-NEW', scan_status: SCAN_STATUS.READ }));
    expect(seen.parsed).toMatchObject({ kind: 'report', key: MESSAGE.PRODUCT_ENTRY_SCAN });
  });

  it('tells the action which plate it held before the alarm that stops it, so the watch the alarm ends has read the plate', () => {
    const out = decode(fromGantry(MESSAGE.ALARM_OCCURRED, { alarm_uuid: 'a-1', alarm_code: GANTRY_ALARM.JAM, severity: 'CRITICAL', active: true, carrier_id: 'PL-7' }));
    expect(bodies(out)).toEqual([
      { channel: 'job', body: expect.objectContaining({ event: JOB_EVENT.STARTED, jobId: ACTION, carrierId: 'PL-7' }) },
      { channel: 'alarm', body: expect.objectContaining({ code: GANTRY_ALARM.JAM, jobId: ACTION, active: true }) },
    ]);
    const [noPart] = decode(fromGantry(MESSAGE.ALARM_OCCURRED, { alarm_uuid: 'a-2', alarm_code: GANTRY_ALARM.NO_PART, severity: 'WARNING', active: true, carrier_id: null }));
    expect(noPart.body?.body).toMatchObject({ code: GANTRY_ALARM.NO_PART, jobId: ACTION });
  });

  it('keeps refill and inventory reports in the event stream, the refills receipted', () => {
    const [refill] = decode(fromGantry(MESSAGE.GANTRY_AUTO_START, { action_type: 'refill', refill_reason: 'idle', location_id: 'MAG-01', destination_id: 'NEST-01', carrier_id: null }));
    expect(refill.parsed).toMatchObject({ kind: 'report', key: MESSAGE.GANTRY_AUTO_START });
    expect(refill.receiptId).toEqual(expect.any(String));
    const [inventory] = decode(fromGantry(MESSAGE.REQUEST_INVENTORY_ACK, { result: ACK_RESULT.ACCEPTED, items: [] }));
    expect(inventory.receiptId).toBeUndefined();
  });

  it('is the gantry fleet\'s codec', () => {
    expect(gantryCodec('line/v1', 'UTC')(floorFleet('gantry')).decode(TOPIC, JSON.stringify(fromGantry(MESSAGE.SCHEDULE_GANTRY_ACK, { result: ACK_RESULT.REJECTED })))).toHaveLength(1);
  });
});
