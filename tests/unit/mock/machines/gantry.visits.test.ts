import { afterEach, describe, expect, it, vi } from 'vitest';

import { ACK_RESULT, MESSAGE, REASON_CODE } from '../../../../src/fleets/spec';
import { GANTRY_ALARM, LOG_EVENTS } from '../../../../src/modules/constants';
import { AREA, GANTRY_FAULT } from '../../../../src/trials';
import { keysOf, specKeysOf } from '../../../fixtures/spec-keys';
import { makeGantryHarness as rig } from '../../../helpers/gantry-harness';
import { programsOf, striking } from '../../../helpers/trial-program';

const programmed = (kind: string) => programsOf(striking(AREA.GANTRY, kind));

afterEach(() => vi.restoreAllMocks());

describe('MockGantry trouble', () => {
  it('answers a repeated request with its stored acknowledgement, and moves only once', async () => {
    const { sendMove, settle, acks, events } = await rig();
    const first = sendMove({}, 'cmd-1');
    await settle();
    const again = sendMove({}, 'cmd-1', 2);
    await settle();
    expect(again.message_id).toBe(first.message_id);
    expect(again.retry).toBe(1);
    expect(acks()).toHaveLength(2);
    expect(acks()[1]).toMatchObject({ result: ACK_RESULT.ACCEPTED, action_id: first.action_id, responding_to_uuid: first.message_id });
    expect(events(MESSAGE.PRODUCT_UNLOAD)).toHaveLength(1);
  });

  it("refuses a trial unit's first move, then takes the next", async () => {
    const { sendMove, settle, acks, events, logged } = await rig({ programs: programmed(GANTRY_FAULT.REFUSED) });
    const first = sendMove({}, 'cmd-1');
    await settle();
    const second = sendMove({}, 'cmd-2');
    await settle();
    expect(acks().map((ack) => [ack.responding_to_uuid, ack.result, ack.reason_code])).toEqual([
      [first.message_id, ACK_RESULT.REJECTED, REASON_CODE.INVALID_PAYLOAD], [second.message_id, ACK_RESULT.ACCEPTED, null],
    ]);
    expect(acks()[0].carrier_id).toBeNull();
    expect(events(MESSAGE.PRODUCT_UNLOAD)).toHaveLength(1);
    expect(logged.contexts(LOG_EVENTS.GANTRY_MOVE_FAILED)).toEqual([expect.objectContaining({ reason: REASON_CODE.INVALID_PAYLOAD })]);
  });

  it('rejects an unload that names no plate to take off', async () => {
    const { sendMove, settle, acks } = await rig();
    sendMove({ carrierId: null });
    await settle();
    expect(acks()[0]).toMatchObject({ result: ACK_RESULT.REJECTED, reason_code: REASON_CODE.INVALID_PAYLOAD });
  });

  it('rejects an action that names no row, column and side, since it keeps no map of printers', async () => {
    const { sendMove, settle, acks } = await rig();
    sendMove({ noCubby: true });
    await settle();
    expect(acks()[0]).toMatchObject({ result: ACK_RESULT.REJECTED, reason_code: REASON_CODE.INVALID_PAYLOAD });
  });

  it('finds no part on the plate: raises an alarm naming the action, moves nothing, sends nothing on (CR-17)', async () => {
    const { sendMove, settle, events, entered, names } = await rig({ programs: programmed(GANTRY_FAULT.EMPTY_BED) });
    const sent = sendMove();
    await settle();
    const [raised] = events(MESSAGE.ALARM_OCCURRED);
    expect(keysOf(raised)).toEqual(specKeysOf('alarm_occurred_action'));
    expect(raised).toMatchObject({ action_id: sent.action_id, alarm_code: GANTRY_ALARM.NO_PART, severity: 'WARNING', active: true, carrier_id: null });
    expect(events(MESSAGE.ALARM_CLEARED)[0]).toMatchObject({ action_id: sent.action_id, active: false });
    expect(names()).toEqual([MESSAGE.SCHEDULE_GANTRY_ACK, MESSAGE.ALARM_OCCURRED, MESSAGE.ALARM_CLEARED]);
    expect(entered).toEqual([]);
  });

  it('jams holding the printed plate: a CRITICAL alarm names the action and the plate, then clears, and nothing goes on', async () => {
    const { sendMove, settle, events, entered, names } = await rig({ programs: programmed(GANTRY_FAULT.ALARM) });
    const sent = sendMove();
    await settle();
    expect(events(MESSAGE.ALARM_OCCURRED)[0]).toMatchObject({ action_id: sent.action_id, alarm_code: GANTRY_ALARM.JAM, severity: 'CRITICAL', caused_stop: true, carrier_id: 'PL-7' });
    expect(names()).toEqual([MESSAGE.SCHEDULE_GANTRY_ACK, MESSAGE.ALARM_OCCURRED, MESSAGE.ALARM_CLEARED]);
    expect(entered).toEqual([]);
  });

  it("runs a trial unit's second move clean, and a unit no trial names", async () => {
    const { sendMove, settle, events } = await rig({ programs: programmed(GANTRY_FAULT.EMPTY_BED) });
    sendMove({ unitId: 'A-1042-1' });
    await settle();
    sendMove({ unitId: 'A-1042-1' });
    await settle();
    sendMove({ unitId: 'B-9-1' });
    await settle();
    expect(events(MESSAGE.ALARM_OCCURRED)).toHaveLength(1);
    expect(events(MESSAGE.PRODUCT_UNLOAD)).toHaveLength(2);
  });

  it('reads a different plate at pick when the trial says, and reports and keeps that plate', async () => {
    const { sendMove, settle, events, gantry } = await rig({ programs: programmed(GANTRY_FAULT.WRONG_TRAY) });
    sendMove({ carrierId: 'PL-7' });
    await settle();
    expect(events(MESSAGE.PRODUCT_UNLOAD)[0]).toMatchObject({ carrier_id: 'PL-7-MISREAD' });
    expect(events(MESSAGE.PRODUCT_PLACED)[0]).toMatchObject({ carrier_id: 'PL-B1', unloaded_carrier_id: 'PL-7-MISREAD' });
    await gantry.stop();
  });

  it('works actions sent back to back one after the other', async () => {
    const { sendMove, settle, events } = await rig();
    sendMove({ printer: 'PRN-001' }, 'cmd-1');
    sendMove({ printer: 'PRN-003' }, 'cmd-2');
    await settle();
    expect(events(MESSAGE.PRODUCT_UNLOAD)).toHaveLength(2);
  });
});
