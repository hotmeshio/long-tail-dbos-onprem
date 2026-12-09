import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  ACK_RESULT, COMMUNICATION, DEPARTURE, EXECUTION_STATUS, MACHINE_STATE, MESSAGE, PROCESS_OUTCOME, STATUS_REASON,
} from '../../../../src/fleets/spec';
import { GANTRY_EVENT, GANTRY_MOVE, LOG_EVENTS } from '../../../../src/modules/constants';
import { makeGantryHarness as rig } from '../../../helpers/gantry-harness';

afterEach(() => vi.restoreAllMocks());

describe('MockGantry', () => {
  it('says BIRTH on its telemetry, then that it is ready for work', async () => {
    const { telemetry, names, gantry, logged } = await rig();
    expect(telemetry()[0]).toMatchObject({ message_name: MESSAGE.CONNECTION_STATUS, status_reason: STATUS_REASON.BIRTH, communication_state: COMMUNICATION.ONLINE });
    expect(names()).toEqual([MESSAGE.READY_FOR_WORK]);
    expect(logged.contexts(LOG_EVENTS.GANTRY_ONLINE)).toEqual([expect.objectContaining({ machineId: 'gantry-01' })]);
    await gantry.stop();
  });

  it('acknowledges an action with its command, its job and the message it answers', async () => {
    const { sendMove, settle, acks } = await rig();
    const sent = sendMove({}, 'cmd-1');
    await settle();
    expect(acks()).toEqual([expect.objectContaining({
      command_id: 'cmd-1', process_job_id: sent.process_job_id, result: ACK_RESULT.ACCEPTED, reason_code: null, responding_to_uuid: sent.message_id,
    })]);
  });

  it('swaps: reads the plate at pick, seats the blank before the printed plate leaves, and names the seated plate', async () => {
    const { sendMove, settle, names, events, entered, gantry } = await rig();
    const sent = sendMove({ printer: 'PRN-002', carrierId: 'PL-7' });
    await settle();
    expect(names()).toEqual([
      MESSAGE.READY_FOR_WORK, MESSAGE.PROCESS_JOB_CREATE_ACK, MESSAGE.MACHINE_STATE_CHANGE, MESSAGE.PROCESS_START,
      MESSAGE.PROCESSING_EVENT_OCCURRED, MESSAGE.PROCESSING_EVENT_OCCURRED, MESSAGE.PROCESSING_EVENT_OCCURRED,
      MESSAGE.PROCESS_END, MESSAGE.PRODUCT_EXIT, MESSAGE.MACHINE_STATE_CHANGE, MESSAGE.READY_FOR_WORK,
    ]);
    expect(events(MESSAGE.PROCESS_START)[0]).toMatchObject({ carrier_id: 'PL-7', process_job_id: sent.process_job_id, product_id: 'A-1042-1' });
    expect(events(MESSAGE.PROCESSING_EVENT_OCCURRED).map((e) => [e.event_code, e.event_sequence, e.carrier_id])).toEqual([
      [GANTRY_EVENT.TRAY_PICKED, 1, 'PL-7'], [GANTRY_EVENT.EMPTY_TRAY_PLACED, 2, 'PL-NEW'], [GANTRY_EVENT.TRAY_ON_OUTFEED, 3, 'PL-7'],
    ]);
    expect(events(MESSAGE.PROCESS_END)[0]).toMatchObject({
      execution_status: EXECUTION_STATUS.COMPLETED, outcome: PROCESS_OUTCOME.PASS, carrier_id: 'PL-7', payload: { placed_carrier_id: 'PL-NEW' },
    });
    expect(events(MESSAGE.PRODUCT_EXIT)[0]).toMatchObject({ carrier_id: 'PL-7', departure_reason: DEPARTURE.NORMAL_TRANSFER });
    expect(entered).toEqual(['PL-7']);
    expect(gantry.position).toBe('PRN-002');
  });

  it('goes from IDLE to EXECUTE and back during an action', async () => {
    const { sendMove, settle, events } = await rig();
    sendMove();
    await settle();
    expect(events(MESSAGE.MACHINE_STATE_CHANGE).map((e) => [e.previous_state, e.current_state])).toEqual([
      [MACHINE_STATE.IDLE, MACHINE_STATE.EXECUTE], [MACHINE_STATE.EXECUTE, MACHINE_STATE.IDLE],
    ]);
  });

  it('loads a bare bed: no pick, no exit, one plate seated', async () => {
    const { sendMove, settle, events, entered } = await rig();
    sendMove({ move: GANTRY_MOVE.LOAD, carrierId: null });
    await settle();
    expect(events(MESSAGE.PROCESS_START)[0]).toMatchObject({ carrier_id: null, product_id: null });
    expect(events(MESSAGE.PROCESSING_EVENT_OCCURRED).map((e) => e.event_code)).toEqual([GANTRY_EVENT.EMPTY_TRAY_PLACED]);
    expect(events(MESSAGE.PROCESS_END)[0].payload).toEqual({ placed_carrier_id: 'PL-NEW' });
    expect(events(MESSAGE.PRODUCT_EXIT)).toEqual([]);
    expect(entered).toEqual([]);
  });

  it('unloads a printer leaving the pool: the plate goes out and nothing is seated', async () => {
    const { sendMove, settle, events, entered } = await rig();
    sendMove({ move: GANTRY_MOVE.UNLOAD, carrierId: 'PL-9' });
    await settle();
    expect(events(MESSAGE.PROCESSING_EVENT_OCCURRED).map((e) => e.event_code)).toEqual([GANTRY_EVENT.TRAY_PICKED, GANTRY_EVENT.TRAY_ON_OUTFEED]);
    expect(events(MESSAGE.PROCESS_END)[0].payload).toEqual({ placed_carrier_id: null });
    expect(entered).toEqual(['PL-9']);
  });

  it('says graceful shutdown on stop, and leaves a Last Will that reads offline', async () => {
    const graceful = await rig();
    await graceful.gantry.stop();
    expect(graceful.telemetry().at(-1)).toMatchObject({ status_reason: STATUS_REASON.GRACEFUL_SHUTDOWN, communication_state: COMMUNICATION.OFFLINE });

    const dropped = await rig();
    dropped.broker.disconnect(dropped.clientId, false);
    await dropped.settle();
    const will = dropped.telemetry().find((body) => body.status_reason === STATUS_REASON.LWT);
    expect(will).toMatchObject({ communication_state: COMMUNICATION.OFFLINE, ts: null });
    expect(will?.prepared_at).toEqual(expect.any(String));
  });
});
