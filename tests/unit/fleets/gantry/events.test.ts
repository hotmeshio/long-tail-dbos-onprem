import { Machines } from '@hotmeshio/long-tail';
import { describe, expect, it } from 'vitest';

import { gantryCodec } from '../../../../src/fleets/gantry/codec';
import { ACTION_TYPE, SentMoves } from '../../../../src/fleets/gantry/encode';
import { gantryEvents } from '../../../../src/fleets/gantry/events';
import { ACK_RESULT, MESSAGE, SCAN_STATUS, specCodec, stationMessage, type StationScope } from '../../../../src/fleets/spec';
import { GANTRY_COMMANDS } from '../../../../src/fleets/gantry/commands';
import { GANTRY_ALARM, GANTRY_STAGE } from '../../../../src/modules/constants';
import { floorFleet } from '../../../helpers/station-harness';

const { JOB_EVENT, JOB_RESULT, REPLY_STATUS } = Machines;
const TOPIC = 'line/v1/site-1/gantry/eqp-host/gantry-01/events';
const SCOPE: StationScope = { siteId: 'site-1', lineId: 'gantry', machineId: 'gantry-01', timezone: 'America/Chicago', stationId: 'gantry-01' };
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

  it('reads a swap as the plate taken off, then the action arrived with the blank seated, receipted once', () => {
    const unload = fromGantry(MESSAGE.PRODUCT_UNLOAD, { process_job_id: 'twin-p1s-02-3-printing~A-1042-1', carrier_id: 'PL-7', action_type: ACTION_TYPE.SWAP, placed_carrier_id: 'PL-NEW' });
    const out = decode(unload);
    expect(bodies(out)).toEqual([
      { channel: 'job', body: expect.objectContaining({ event: JOB_EVENT.STARTED, jobId: ACTION, carrierId: 'PL-7' }) },
      { channel: 'job', body: expect.objectContaining({ event: JOB_EVENT.ARRIVED, jobId: ACTION, carrierId: 'PL-7', result: JOB_RESULT.OK, detail: { placedCarrierId: 'PL-NEW', swap: true } }) },
    ]);
    expect(out.map((seen) => seen.receiptId).filter(Boolean)).toEqual([unload.message_id]);
  });

  it('reads an unload that left the bed bare as arrived with no plate seated', () => {
    const [, arrived] = decode(fromGantry(MESSAGE.PRODUCT_UNLOAD, { carrier_id: 'PL-7', action_type: ACTION_TYPE.UNLOAD, placed_carrier_id: null }));
    expect(arrived.body?.body).toMatchObject({ event: JOB_EVENT.ARRIVED, detail: { placedCarrierId: null, swap: false } });
  });

  it('reads a placement scan as the stage placed, naming the plate read, and a NO_READ as no plate', () => {
    const [placed] = decode(fromGantry(MESSAGE.PRODUCT_ENTRY_SCAN, { carrier_id: 'PL-NEW', scan_data: 'PL-NEW', scan_status: SCAN_STATUS.READ }));
    expect(placed.body?.body).toMatchObject({ event: JOB_EVENT.PROGRESS, jobId: ACTION, stage: GANTRY_STAGE.PLACED, carrierId: 'PL-NEW' });
    expect(placed.receiptId).toEqual(expect.any(String));
    const [missed] = decode(fromGantry(MESSAGE.PRODUCT_ENTRY_SCAN, { carrier_id: null, scan_data: null, scan_status: SCAN_STATUS.NO_READ }));
    expect(missed.body?.body).toMatchObject({ stage: GANTRY_STAGE.PLACED, carrierId: null, detail: { scanStatus: SCAN_STATUS.NO_READ } });
  });

  it('closes a load at its placement scan, naming no plate on the arrival, and never a swap\'s scan', () => {
    const sent = new SentMoves();
    sent.noteLoad(ACTION);
    const loads = specCodec({ root: 'line/v1', fleet: floorFleet('gantry'), timezone: 'UTC', commands: GANTRY_COMMANDS, events: gantryEvents(sent) });
    const scan = fromGantry(MESSAGE.PRODUCT_ENTRY_SCAN, { carrier_id: 'PL-NEW', scan_data: 'PL-NEW', scan_status: SCAN_STATUS.READ });
    expect(bodies(decode(scan, loads))).toEqual([
      { channel: 'job', body: expect.objectContaining({ event: JOB_EVENT.PROGRESS, stage: GANTRY_STAGE.PLACED, carrierId: 'PL-NEW' }) },
      { channel: 'job', body: expect.objectContaining({ event: JOB_EVENT.ARRIVED, jobId: ACTION, unitId: ACTION, carrierId: null, result: JOB_RESULT.OK }) },
    ]);
    expect(decode(scan)).toHaveLength(1);
  });

  it('reads the exit as released, by the finished job, since it names no action', () => {
    const [released] = decode(fromGantry(MESSAGE.PRODUCT_EXIT, { action_id: undefined, process_job_id: 'job-1', carrier_id: 'PL-7', departure_reason: 'NORMAL_TRANSFER' }));
    expect(released.body?.body).toMatchObject({ event: JOB_EVENT.RELEASED, jobId: 'job-1', carrierId: 'PL-7' });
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
