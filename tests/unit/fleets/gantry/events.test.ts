import { Machines } from '@hotmeshio/long-tail';
import { describe, expect, it } from 'vitest';

import { gantryCodec } from '../../../../src/fleets/gantry/codec';
import { SentMoves } from '../../../../src/fleets/gantry/encode';
import { gantryEvents } from '../../../../src/fleets/gantry/events';
import { ACK_RESULT, EXECUTION_STATUS, MESSAGE, PROCESS_OUTCOME, specCodec, stationMessage, type StationScope } from '../../../../src/fleets/spec';
import { GANTRY_COMMANDS } from '../../../../src/fleets/gantry/commands';
import { GANTRY_DEFECT } from '../../../../src/fleets/gantry/catalog';
import { GANTRY_EVENT, GANTRY_FAIL } from '../../../../src/modules/constants';
import { floorFleet } from '../../../helpers/station-harness';

const { CHANNEL, JOB_EVENT, JOB_RESULT, REPLY_STATUS } = Machines;
const TOPIC = 'line/v1/site-1/gantry/eqp-host/gantry-01/events';
const SCOPE: StationScope = { siteId: 'site-1', lineId: 'gantry', machineId: 'gantry-01', timezone: 'America/Chicago', stationId: 'gantry-01' };
const codec = gantryCodec('line/v1', 'America/Chicago')(floorFleet('gantry'));

let n = 0;
/** One message from the gantry about job job-1, as the spec writes it. */
function fromGantry(name: string, fields: Record<string, unknown> = {}, payload: Record<string, unknown> = {}, respondingTo: string | null = null) {
  const messageId = `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  return stationMessage(name, SCOPE, { messageId, at: new Date('2026-12-09T15:00:00.000Z'), respondingTo }, { process_job_id: 'job-1', product_id: 'A-1042-1', ...fields }, payload);
}

const decode = (message: Record<string, unknown>, using = codec) => using.decode(TOPIC, JSON.stringify(message));
const bodies = (out: ReturnType<typeof decode>) => out.map((seen) => ({ channel: seen.parsed?.kind, body: seen.body?.body as Record<string, any> }));

describe('gantryEvents', () => {
  it('reads an accepted ack as the command accepted, by its command_id', () => {
    const [reply] = decode(fromGantry(MESSAGE.PROCESS_JOB_CREATE_ACK, { command_id: 'cmd-1', result: ACK_RESULT.ACCEPTED, reason_code: null }));
    expect(reply.parsed).toMatchObject({ kind: 'reply' });
    expect(reply.body?.body).toEqual({ cmdId: 'cmd-1', status: REPLY_STATUS.ACCEPTED, reason: '' });
    expect(reply.receiptId).toBeUndefined();
  });

  it('finds the command of an ack that names only the message it answers', () => {
    const sent = new SentMoves();
    sent.note('m-job', 'cmd-9');
    const own = specCodec({ root: 'line/v1', fleet: floorFleet('gantry'), timezone: 'UTC', commands: GANTRY_COMMANDS, events: gantryEvents(sent) });
    const [reply] = decode(fromGantry(MESSAGE.PROCESS_JOB_CREATE_ACK, { result: ACK_RESULT.ACCEPTED }, {}, 'm-job'), own);
    expect(reply.body?.body).toMatchObject({ cmdId: 'cmd-9' });
  });

  it('reads a rejected ack as the command refused and the job withdrawn, each under its own id', () => {
    const out = decode(fromGantry(MESSAGE.PROCESS_JOB_CREATE_ACK, { command_id: 'cmd-1', result: ACK_RESULT.REJECTED, reason_code: 'INVALID_PAYLOAD' }));
    expect(bodies(out)).toEqual([
      { channel: 'reply', body: { cmdId: 'cmd-1', status: REPLY_STATUS.REFUSED, reason: 'INVALID_PAYLOAD' } },
      { channel: 'job', body: expect.objectContaining({ event: JOB_EVENT.WITHDRAWN, jobId: 'job-1', reason: 'INVALID_PAYLOAD' }) },
    ]);
    expect(out[0].body?.id).not.toBe(out[1].body?.id);
  });

  it('reads the start as the job started, with the plate read at pick', () => {
    const [started] = decode(fromGantry(MESSAGE.PROCESS_START, { carrier_id: 'PL-7' }));
    expect(started.body?.body).toMatchObject({ event: JOB_EVENT.STARTED, jobId: 'job-1', unitId: 'A-1042-1', carrierId: 'PL-7' });
    expect(started.receiptId).toEqual(expect.any(String));
    expect(started.violations).toEqual([]);
  });

  it('reads each processing event as progress that names its stage', () => {
    const [progress] = decode(fromGantry(MESSAGE.PROCESSING_EVENT_OCCURRED, { event_code: GANTRY_EVENT.EMPTY_TRAY_PLACED, event_sequence: 2, carrier_id: 'PL-NEW' }));
    expect(progress.body?.body).toMatchObject({ event: JOB_EVENT.PROGRESS, stage: GANTRY_EVENT.EMPTY_TRAY_PLACED, detail: { sequence: 2, carrierId: 'PL-NEW' } });
  });

  it('reads a passed end as arrived, receipted, then finished under its own id with the seated plate', () => {
    const end = fromGantry(MESSAGE.PROCESS_END, { carrier_id: 'PL-7', execution_status: EXECUTION_STATUS.COMPLETED, outcome: PROCESS_OUTCOME.PASS }, { placed_carrier_id: 'PL-NEW' });
    const [arrived, finished] = decode(end);
    expect(arrived.body?.body).toMatchObject({ event: JOB_EVENT.ARRIVED, carrierId: 'PL-7' });
    expect(arrived.receiptId).toBe(end.message_id);
    expect(finished.body?.body).toMatchObject({ event: JOB_EVENT.FINISHED, result: JOB_RESULT.OK, detail: { placedCarrierId: 'PL-NEW' } });
    expect(finished.receiptId).toBeUndefined();
    expect(finished.body?.id).not.toBe(end.message_id);
  });

  it('reads a failed end as the job withdrawn, its defect code read as the site names it', () => {
    const [withdrawn] = decode(fromGantry(MESSAGE.PROCESS_END, {
      execution_status: EXECUTION_STATUS.FAILED, outcome: PROCESS_OUTCOME.FAIL, fail_reason_code: GANTRY_DEFECT.NO_PART_ON_BED,
    }));
    expect(withdrawn.body?.body).toMatchObject({ event: JOB_EVENT.WITHDRAWN, reason: GANTRY_FAIL.NO_PART_ON_BED });
  });

  it('keeps a defect code it does not know as the code itself, and an aborted end without one as its status', () => {
    const [unknown] = decode(fromGantry(MESSAGE.PROCESS_END, { execution_status: EXECUTION_STATUS.FAILED, outcome: PROCESS_OUTCOME.FAIL, fail_reason_code: 2999 }));
    expect(unknown.body?.body).toMatchObject({ event: JOB_EVENT.WITHDRAWN, reason: '2999' });
    const [aborted] = decode(fromGantry(MESSAGE.PROCESS_END, { execution_status: EXECUTION_STATUS.ABORTED, outcome: PROCESS_OUTCOME.FAIL, fail_reason_code: null }));
    expect(aborted.body?.body).toMatchObject({ event: JOB_EVENT.WITHDRAWN, reason: EXECUTION_STATUS.ABORTED });
  });

  it('reads the exit as the job released', () => {
    const [released] = decode(fromGantry(MESSAGE.PRODUCT_EXIT, { carrier_id: 'PL-7', departure_reason: 'NORMAL_TRANSFER' }));
    expect(released.body?.body).toMatchObject({ event: JOB_EVENT.RELEASED, carrierId: 'PL-7' });
  });

  it('reads ready_for_work as the ready signal, and keeps anything else as a report', () => {
    const [ready] = decode(fromGantry(MESSAGE.READY_FOR_WORK, { carrier_id: null }));
    expect(ready.parsed).toMatchObject({ kind: CHANNEL.READY });
    expect(ready.body?.body).toEqual({ ready: true });
    const [state] = decode(fromGantry(MESSAGE.MACHINE_STATE_CHANGE, { state_previous: 'IDLE', state_current: 'EXECUTE', state_model: 'PACKML_TR88_2022' }));
    expect(state.parsed).toMatchObject({ kind: 'report', key: MESSAGE.MACHINE_STATE_CHANGE });
  });
});
