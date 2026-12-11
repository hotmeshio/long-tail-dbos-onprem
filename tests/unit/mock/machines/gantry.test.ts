import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  ACK_RESULT, COMMUNICATION, DEPARTURE, EXECUTION_STATUS, MACHINE_STATE, MESSAGE, PROCESS_OUTCOME, SAFETY_STATE, STATE_MODEL, STATUS_REASON, UNIT_MODE,
} from '../../../../src/fleets/spec';
import { keysOf, specKeysOf } from '../../../fixtures/spec-keys';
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

  it('acknowledges an action with its job and the message it answers, in the spec shape', async () => {
    const { sendMove, settle, acks } = await rig();
    const sent = sendMove({}, 'cmd-1');
    await settle();
    const [ack] = acks();
    expect(keysOf(ack)).toEqual(specKeysOf(MESSAGE.PROCESS_JOB_CREATE_ACK));
    expect(ack).toMatchObject({
      process_job_id: sent.process_job_id, result: ACK_RESULT.ACCEPTED, reason_code: null, responding_to_uuid: sent.message_id, carrier_id: null, retry: 0,
    });
    expect(ack.detail).toEqual(expect.any(String));
    expect(ack).not.toHaveProperty('command_id');
  });

  it('writes each event with the keys the spec lists, and ready_for_work with none of its own', async () => {
    const { sendMove, settle, events } = await rig();
    sendMove();
    await settle();
    for (const name of [MESSAGE.READY_FOR_WORK, MESSAGE.PROCESS_START, MESSAGE.PROCESSING_EVENT_OCCURRED, MESSAGE.PROCESS_END, MESSAGE.PRODUCT_EXIT, MESSAGE.MACHINE_STATE_CHANGE]) {
      expect(keysOf(events(name)[0])).toEqual(specKeysOf(name));
    }
    expect(events(MESSAGE.READY_FOR_WORK)[0]).toMatchObject({ carrier_id: null, payload: {} });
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
    expect(events(MESSAGE.PROCESSING_EVENT_OCCURRED)[0]).toMatchObject({
      work_order_id: 'A-1042-1', recipe_id: 'move-plate', recipe_version: '1', event_catalog_version: 'gantry-1', process_step: GANTRY_MOVE.SWAP,
      payload: { target_machine_id: 'PRN-002' },
    });
    expect(events(MESSAGE.PROCESS_END)[0]).toMatchObject({
      execution_status: EXECUTION_STATUS.COMPLETED, outcome: PROCESS_OUTCOME.PASS, fail_reason_code: 0, defect_catalog_version: 'gantry-1',
      carrier_id: 'PL-7', consumed_lots: [], artifacts: [], payload: { target_machine_id: 'PRN-002', placed_carrier_id: 'PL-NEW' },
    });
    expect(events(MESSAGE.PROCESS_END)[0].duration_sec).toEqual(expect.any(Number));
    expect(events(MESSAGE.PRODUCT_EXIT)[0]).toMatchObject({ carrier_id: 'PL-7', departure_reason: DEPARTURE.NORMAL_TRANSFER, destination_station_id: 'mount-01' });
    expect(entered).toEqual(['PL-7']);
    expect(gantry.position).toBe('PRN-002');
  });

  it('goes from IDLE to EXECUTE and back during an action', async () => {
    const { sendMove, settle, events } = await rig();
    sendMove();
    await settle();
    const changes = events(MESSAGE.MACHINE_STATE_CHANGE);
    expect(changes.map((e) => [e.state_previous, e.state_current])).toEqual([
      [MACHINE_STATE.IDLE, MACHINE_STATE.EXECUTE], [MACHINE_STATE.EXECUTE, MACHINE_STATE.IDLE],
    ]);
    expect(changes[0]).toMatchObject({
      state_model: STATE_MODEL, unit_mode_current: UNIT_MODE.PRODUCE, safety_state: SAFETY_STATE.NORMAL, state_reason_code: GANTRY_MOVE.SWAP, carrier_id: null,
    });
  });

  it('loads a bare bed: no pick, no exit, one plate seated', async () => {
    const { sendMove, settle, events, entered } = await rig();
    sendMove({ move: GANTRY_MOVE.LOAD, carrierId: null });
    await settle();
    const sent = events(MESSAGE.PROCESS_START)[0];
    expect(sent).toMatchObject({ carrier_id: null });
    expect(sent.product_id).toMatch(/^job-/);
    expect(events(MESSAGE.PROCESSING_EVENT_OCCURRED).map((e) => e.event_code)).toEqual([GANTRY_EVENT.EMPTY_TRAY_PLACED]);
    expect(events(MESSAGE.PROCESS_END)[0].payload).toEqual({ target_machine_id: 'PRN-002', placed_carrier_id: 'PL-NEW' });
    expect(events(MESSAGE.PRODUCT_EXIT)).toEqual([]);
    expect(entered).toEqual([]);
  });

  it('unloads a printer leaving the pool: the plate goes out and nothing is seated', async () => {
    const { sendMove, settle, events, entered } = await rig();
    sendMove({ move: GANTRY_MOVE.UNLOAD, carrierId: 'PL-9' });
    await settle();
    expect(events(MESSAGE.PROCESSING_EVENT_OCCURRED).map((e) => e.event_code)).toEqual([GANTRY_EVENT.TRAY_PICKED, GANTRY_EVENT.TRAY_ON_OUTFEED]);
    expect(events(MESSAGE.PROCESS_END)[0].payload).toEqual({ target_machine_id: 'PRN-002', placed_carrier_id: null });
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
