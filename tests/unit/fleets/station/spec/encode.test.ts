import { Machines } from '@hotmeshio/long-tail';
import { describe, expect, it } from 'vitest';

import { MESSAGE } from '../../../../../src/fleets/station/spec';
import { encodeCommand, encodeReceipts } from '../../../../../src/fleets/station/spec/encode';
import { keysOf, specKeysOf } from '../../../../fixtures/spec-keys';
import { floorFleet, processJobFor } from '../../../../helpers/station-harness';
import { COMMANDS_TOPIC, EDGE_UUID } from '../../../../helpers/spec-messages';

const ident = Machines.identOf(floorFleet('line-01'), 'edge-01');
const job = processJobFor('PL-7');

describe('encodeCommand', () => {
  it('writes the job as process_job_create on the station\'s commands topic, in the spec shape', () => {
    const [wire] = encodeCommand('line/v1', 'America/Chicago', ident, { cmdId: 'row-1:answer', op: MESSAGE.PROCESS_JOB_CREATE, args: { ...job }, issuedAt: '2026-12-07T15:00:00.000Z' });
    const message = JSON.parse(wire.payload);
    expect(wire.topic).toBe(COMMANDS_TOPIC);
    expect(keysOf(message)).toEqual(specKeysOf(MESSAGE.PROCESS_JOB_CREATE));
    expect(message).toMatchObject({
      message_name: MESSAGE.PROCESS_JOB_CREATE, command_id: 'row-1:answer', machine_id: EDGE_UUID, publisher_id: 'automation_manager',
      responding_to_uuid: null, is_retry: false, ts: '2026-12-07T15:00:00.000Z', process_job_id: job.process_job_id, units: job.units,
    });
  });

  it('keeps the message id when the job is sent again, and says it is a retry', () => {
    const send = (retry: boolean) => JSON.parse(encodeCommand('line/v1', 'UTC', ident, { cmdId: 'row-1:answer', op: MESSAGE.PROCESS_JOB_CREATE, args: { ...job }, retry })[0].payload);
    const [first, again] = [send(false), send(true)];
    expect(again.message_id).toBe(first.message_id);
    expect([first.is_retry, again.is_retry]).toEqual([false, true]);
  });

  it('writes nothing for any other command', () => {
    expect(encodeCommand('line/v1', 'UTC', ident, { cmdId: 'c-1', op: 'pause' })).toEqual([]);
  });
});

describe('encodeReceipts', () => {
  it('confirms each event with its own event_receipt, one id each', () => {
    const now = new Date('2026-12-07T15:00:01.000Z');
    const wires = encodeReceipts('line/v1', 'America/Chicago', ident, ['e-1', 'e-2'], now);
    const messages = wires.map((wire) => JSON.parse(wire.payload));
    expect(wires.map((wire) => wire.topic)).toEqual([COMMANDS_TOPIC, COMMANDS_TOPIC]);
    expect(messages.map((message) => message.message_ids)).toEqual([['e-1'], ['e-2']]);
    for (const message of messages) {
      expect(keysOf(message)).toEqual(specKeysOf(MESSAGE.EVENT_RECEIPT));
      expect(message).toMatchObject({ committed_at: now.toISOString(), is_retry: false, responding_to_uuid: null });
    }
  });
});
