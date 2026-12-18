import { Machines } from '@hotmeshio/long-tail';
import { describe, expect, it } from 'vitest';

import { MESSAGE } from '../../../../src/fleets/spec';
import { actionIdOf, encodeCommand, encodeReceipts } from '../../../../src/fleets/spec/encode';
import { keysOf, specKeysOf } from '../../../fixtures/spec-keys';
import { floorFleet, processJobFor, wireIdentOf } from '../../../helpers/station-harness';
import { COMMANDS_TOPIC, EDGE_UUID } from '../../../helpers/spec-messages';

const ident = wireIdentOf(floorFleet('trimmer'), 'trim-01');
const job = processJobFor('PL-7');

describe('encodeCommand', () => {
  it('writes the job as process_job_create on the station\'s commands topic, in the spec shape', () => {
    const [wire] = encodeCommand('line/v1', 'America/Chicago', ident, { cmdId: 'row-1:answer', op: MESSAGE.PROCESS_JOB_CREATE, args: { ...job }, issuedAt: '2026-12-07T15:00:00.000Z' });
    const message = JSON.parse(wire.payload);
    expect(wire.topic).toBe(COMMANDS_TOPIC);
    expect(keysOf(message)).toEqual(specKeysOf(MESSAGE.PROCESS_JOB_CREATE));
    expect(message).toMatchObject({
      message_name: MESSAGE.PROCESS_JOB_CREATE, action_id: actionIdOf('row-1:answer'), machine_id: EDGE_UUID, publisher_id: 'automation_manager',
      responding_to_uuid: null, retry: 0, ts: '2026-12-07T15:00:00.000Z', process_job_id: job.process_job_id, units: job.units,
    });
  });

  it('writes the answer to a material load in the glue proposal\'s shape, naming the load it answers and no action', () => {
    const args = {
      responding_to_uuid: 'd6aac14d-efec-4b52-8228-63ea1a045605', carrier_id: 'L17', location_id: 'G1', result: 'ACCEPTED', reason_code: null,
      material_id: 'GLUE', lot_number: 'B4', quantity: 1500, unit_of_measure: 'g', valid_until: '2026-12-18T16:00:00.000Z',
    };
    const [wire] = encodeCommand('line/v1', 'UTC', ident, { cmdId: 'row-2:answer', op: MESSAGE.INPUT_MATERIAL_RECEIVED_ACK, args });
    const message = JSON.parse(wire.payload);
    expect(wire.topic).toBe(COMMANDS_TOPIC);
    expect(keysOf(message)).toEqual(specKeysOf(MESSAGE.INPUT_MATERIAL_RECEIVED_ACK));
    expect(message).toMatchObject({ responding_to_uuid: args.responding_to_uuid, result: 'ACCEPTED', lot_number: 'B4', valid_until: args.valid_until });
  });

  it('keeps the message id when the job is sent again, and counts the resend in retry', () => {
    const send = (attempt: number) => JSON.parse(encodeCommand('line/v1', 'UTC', ident, { cmdId: 'row-1:answer', op: MESSAGE.PROCESS_JOB_CREATE, args: { ...job }, attempt })[0].payload);
    const [first, second, third] = [send(1), send(2), send(3)];
    expect(new Set([first.message_id, second.message_id, third.message_id]).size).toBe(1);
    expect([first.retry, second.retry, third.retry]).toEqual([0, 1, 2]);
  });

  it('names the action with a UUID from its command id, the same on every resend', () => {
    const send = (attempt: number) => JSON.parse(encodeCommand('line/v1', 'UTC', ident, { cmdId: 'row-1:answer', op: MESSAGE.PROCESS_JOB_CREATE, args: { ...job }, attempt })[0].payload);
    expect(send(1).action_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(send(2).action_id).toBe(send(1).action_id);
    expect(send(1)).not.toHaveProperty('command_id');
  });

  it('counts a resend flagged only as a retry once', () => {
    const message = JSON.parse(encodeCommand('line/v1', 'UTC', ident, { cmdId: 'row-1:answer', op: MESSAGE.PROCESS_JOB_CREATE, args: { ...job }, retry: true })[0].payload);
    expect(message.retry).toBe(1);
  });

  it('writes nothing for any other command', () => {
    expect(encodeCommand('line/v1', 'UTC', ident, { cmdId: 'c-1', op: 'pause' })).toEqual([]);
  });
});

describe('encodeReceipts', () => {
  it('confirms each event with its own event_receipt, answering that event', () => {
    const now = new Date('2026-12-07T15:00:01.000Z');
    const wires = encodeReceipts('line/v1', 'America/Chicago', ident, ['e-1', 'e-2'], now);
    const messages = wires.map((wire) => JSON.parse(wire.payload));
    expect(wires.map((wire) => wire.topic)).toEqual([COMMANDS_TOPIC, COMMANDS_TOPIC]);
    expect(messages.map((message) => message.responding_to_uuid)).toEqual(['e-1', 'e-2']);
    for (const message of messages) {
      expect(keysOf(message)).toEqual(specKeysOf(MESSAGE.EVENT_RECEIPT));
      expect(message).toMatchObject({ committed_at: now.toISOString(), retry_attempt_no: 0 });
      expect(message).not.toHaveProperty('retry');
      expect(message).not.toHaveProperty('message_ids');
    }
  });

  it('copies the attempt each event arrived as into retry_attempt_no', () => {
    const attempts: Record<string, number> = { 'e-1': 0, 'e-2': 2 };
    const wires = encodeReceipts('line/v1', 'UTC', ident, ['e-1', 'e-2'], new Date(), (id) => attempts[id]);
    expect(wires.map((wire) => JSON.parse(wire.payload).retry_attempt_no)).toEqual([0, 2]);
  });

  it('keeps a receipt\'s message id the same however often it is written', () => {
    const [a] = encodeReceipts('line/v1', 'UTC', ident, ['e-1'], new Date('2026-12-07T15:00:01.000Z'));
    const [b] = encodeReceipts('line/v1', 'UTC', ident, ['e-1'], new Date('2026-12-07T15:00:09.000Z'));
    expect(JSON.parse(a.payload).message_id).toBe(JSON.parse(b.payload).message_id);
  });
});
