import { afterEach, describe, expect, it, vi } from 'vitest';

import { ACK_RESULT, EXECUTION_STATUS, MESSAGE, PROCESS_OUTCOME, REASON_CODE } from '../../../../src/fleets/spec';
import { GANTRY_DEFECT } from '../../../../src/fleets/gantry/catalog';
import { GANTRY_EVENT, GANTRY_FAIL, LOG_EVENTS } from '../../../../src/modules/constants';
import { makeGantryHarness as rig } from '../../../helpers/gantry-harness';

afterEach(() => vi.restoreAllMocks());

describe('MockGantry trouble', () => {
  it('answers a repeated job with its stored acknowledgement, and moves only once', async () => {
    const { sendMove, settle, acks, events } = await rig();
    const first = sendMove({}, 'cmd-1');
    await settle();
    const again = sendMove({}, 'cmd-1', 2);
    await settle();
    expect(again.message_id).toBe(first.message_id);
    expect(again.retry).toBe(1);
    expect(acks()).toHaveLength(2);
    expect(acks()[1]).toMatchObject({ result: ACK_RESULT.ACCEPTED, process_job_id: first.process_job_id, responding_to_uuid: first.message_id });
    expect(events(MESSAGE.PROCESS_START)).toHaveLength(1);
  });

  it('rejects as many actions as it is set to refuse, then takes the next', async () => {
    const { sendMove, settle, acks, events, logged } = await rig({ refuses: 1 });
    const first = sendMove({}, 'cmd-1');
    await settle();
    const second = sendMove({}, 'cmd-2');
    await settle();
    expect(acks().map((ack) => [ack.responding_to_uuid, ack.result, ack.reason_code])).toEqual([
      [first.message_id, ACK_RESULT.REJECTED, REASON_CODE.INVALID_PAYLOAD], [second.message_id, ACK_RESULT.ACCEPTED, null],
    ]);
    expect(acks()[0].detail).toEqual(expect.any(String));
    expect(events(MESSAGE.PROCESS_START)).toHaveLength(1);
    expect(logged.contexts(LOG_EVENTS.GANTRY_MOVE_FAILED)).toEqual([expect.objectContaining({ reason: REASON_CODE.INVALID_PAYLOAD })]);
  });

  it('rejects a swap that names no plate to pick', async () => {
    const { sendMove, settle, acks } = await rig();
    sendMove({ carrierId: null });
    await settle();
    expect(acks()[0]).toMatchObject({ result: ACK_RESULT.REJECTED, reason_code: REASON_CODE.INVALID_PAYLOAD });
  });

  it('ends a pickup that finds no plate as failed, sends nothing to the outfeed, and is ready again', async () => {
    const { sendMove, settle, events, entered, names } = await rig({ emptyBeds: 1 });
    sendMove();
    await settle();
    expect(events(MESSAGE.PROCESS_END)[0]).toMatchObject({
      execution_status: EXECUTION_STATUS.FAILED, outcome: PROCESS_OUTCOME.FAIL, fail_reason_code: GANTRY_DEFECT.NO_PART_ON_BED, defect_catalog_version: 'gantry-1',
    });
    expect(events(MESSAGE.MACHINE_STATE_CHANGE).at(-1)).toMatchObject({ state_current: 'IDLE', state_reason_code: GANTRY_FAIL.NO_PART_ON_BED });
    expect(events(MESSAGE.PROCESSING_EVENT_OCCURRED)).toEqual([]);
    expect(events(MESSAGE.PRODUCT_EXIT)).toEqual([]);
    expect(entered).toEqual([]);
    expect(names().at(-1)).toBe(MESSAGE.READY_FOR_WORK);
  });

  it('reads a different plate at pick when set to misread, and sends that plate on', async () => {
    const plates = ['PL-READ', 'PL-NEW'];
    const { sendMove, settle, events, entered } = await rig({ wrongTrays: 1, mintPlate: () => plates.shift() ?? 'PL-X' });
    sendMove({ carrierId: 'PL-7' });
    await settle();
    expect(events(MESSAGE.PROCESS_START)[0].carrier_id).toBe('PL-READ');
    expect(events(MESSAGE.PROCESSING_EVENT_OCCURRED).find((e) => e.event_code === GANTRY_EVENT.TRAY_PICKED)?.carrier_id).toBe('PL-READ');
    expect(events(MESSAGE.PROCESS_END)[0].payload).toEqual({ target_machine_id: 'PRN-002', placed_carrier_id: 'PL-NEW' });
    expect(entered).toEqual(['PL-READ']);
  });

  it('works actions sent back to back one after the other, and says ready once both are done', async () => {
    const { sendMove, settle, events, names } = await rig();
    sendMove({ printer: 'PRN-001' }, 'cmd-1');
    sendMove({ printer: 'PRN-003' }, 'cmd-2');
    await settle();
    expect(events(MESSAGE.PROCESS_END)).toHaveLength(2);
    const ready = names().map((name, at) => (name === MESSAGE.READY_FOR_WORK ? at : -1)).filter((at) => at >= 0);
    expect(ready).toEqual([0, names().length - 1]);
  });
});
