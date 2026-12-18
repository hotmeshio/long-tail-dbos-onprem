import { Machines } from '@hotmeshio/long-tail';
import { describe, expect, it } from 'vitest';

import { ACTION_TYPE, SentMoves, encodeMove, moveFields } from '../../../../src/fleets/gantry/encode';
import { MESSAGE, stableMessageId } from '../../../../src/fleets/spec';
import { GANTRY_MOVE } from '../../../../src/modules/constants';
import { GANTRY_UUID } from '../../../../src/floor/tutorial-floor';
import { keysOf, specKeysOf } from '../../../fixtures/spec-keys';
import { floorFleet, wireIdentOf } from '../../../helpers/station-harness';

const fleet = floorFleet('gantry');
const ident = wireIdentOf(fleet, 'gantry-01');
const ACTION_ID = '5b0c2a91-6f3e-5d11-8a2b-0c9d8e7f6a51';
const PRINTER_ID = '0d1e2f3a-4b5c-5d6e-8f70-8192a3b4c5d6';
const dispatch = (action: string, extra: Record<string, unknown> = {}, parameters: Record<string, unknown> = {}) => ({
  cmdId: 'cmd-1',
  op: Machines.OP.DISPATCH,
  issuedAt: '2026-12-09T15:00:00.000Z',
  args: {
    jobId: ACTION_ID,
    orderRef: 'A-1042-1',
    recipe: { id: 'move-plate', version: '1' },
    units: [{ unitId: 'A-1042-1', carrierId: 'PL-7' }],
    parameters: {
      action, targetMachineId: 'PRN-002', printerId: PRINTER_ID, printerLocation: 'line-01-P02', cubby: { row: 0, column: 0, side: 1 }, plateType: 'textured-pei',
      printJobId: 'twin-p1s-02-3-printing~A-1042-1', ...parameters,
    },
    ...extra,
  },
});

describe('moveFields', () => {
  it('reads an unload from the dispatch of a gantry handoff: the action, the printer by id, location and rack place, the plate expected, a swap allowed', () => {
    expect(moveFields(dispatch(GANTRY_MOVE.UNLOAD))).toEqual({
      action_id: ACTION_ID, process_job_id: 'twin-p1s-02-3-printing~A-1042-1', printer_id: PRINTER_ID, printer_location: 'line-01-P02',
      printer_row: 0, printer_column: 0, printer_side: 1, action_type: ACTION_TYPE.UNLOAD, plate_type: 'textured-pei', carrier_id: 'PL-7', allow_swap: true,
    });
  });

  it('reads a load with no plate, so the gantry picks the blank, and no swap', () => {
    const load = moveFields(dispatch(GANTRY_MOVE.LOAD, {}, { printJobId: null }));
    expect(load).toMatchObject({ action_type: ACTION_TYPE.LOAD, carrier_id: null, process_job_id: ACTION_ID });
    expect(load).not.toHaveProperty('allow_swap');
  });

  it('reads nothing from a dispatch that names no action, printer, location or rack place', () => {
    expect(moveFields(dispatch(GANTRY_MOVE.UNLOAD, { jobId: undefined }))).toBeNull();
    expect(moveFields(dispatch(GANTRY_MOVE.UNLOAD, {}, { printerLocation: undefined }))).toBeNull();
    expect(moveFields(dispatch(GANTRY_MOVE.UNLOAD, {}, { printerId: '' }))).toBeNull();
    expect(moveFields(dispatch(GANTRY_MOVE.UNLOAD, {}, { cubby: { row: 0, column: 0 } }))).toBeNull();
  });
});

describe('encodeMove', () => {
  it('sends a dispatch as schedule_gantry on the commands topic, under a message id from its command id', () => {
    const sent = new SentMoves();
    const [wire] = encodeMove('line/v1', 'America/Chicago', ident, dispatch(GANTRY_MOVE.UNLOAD), sent);
    const message = JSON.parse(wire.payload);
    expect(wire.topic).toBe(`line/v1/site-1/line-01/host-eqp/${GANTRY_UUID}/commands`);
    expect(keysOf(message)).toEqual(specKeysOf(MESSAGE.SCHEDULE_GANTRY));
    expect(message).toMatchObject({
      message_name: MESSAGE.SCHEDULE_GANTRY, schema_version: '1.2', action_id: ACTION_ID, retry: 0, ts: '2026-12-09T15:00:00.000Z',
      responding_to_uuid: null, action_type: ACTION_TYPE.UNLOAD, allow_swap: true,
    });
    expect(message.message_id).toBe(stableMessageId('cmd-1', MESSAGE.SCHEDULE_GANTRY));
    expect([sent.cmdOf(message.message_id), sent.cmdOf(ACTION_ID)]).toEqual(['cmd-1', 'cmd-1']);
  });

  it('writes a load with the keys the spec gives it, and remembers it as a load so its placement scan closes it', () => {
    const sent = new SentMoves();
    const [wire] = encodeMove('line/v1', 'UTC', ident, dispatch(GANTRY_MOVE.LOAD, {}, { printJobId: null }), sent);
    expect(keysOf(JSON.parse(wire.payload))).toEqual(specKeysOf('schedule_gantry_load'));
    expect(sent.isLoad(ACTION_ID)).toBe(true);
    const unloads = new SentMoves();
    encodeMove('line/v1', 'UTC', ident, dispatch(GANTRY_MOVE.UNLOAD), unloads);
    expect(unloads.isLoad(ACTION_ID)).toBe(false);
  });

  it('keeps the message id and the action on a resend, and counts it in retry', () => {
    const first = JSON.parse(encodeMove('line/v1', 'UTC', ident, dispatch(GANTRY_MOVE.UNLOAD), new SentMoves())[0].payload);
    const again = JSON.parse(encodeMove('line/v1', 'UTC', ident, { ...dispatch(GANTRY_MOVE.UNLOAD), attempt: 2, retry: true }, new SentMoves())[0].payload);
    expect([again.message_id, again.action_id]).toEqual([first.message_id, first.action_id]);
    expect([first.retry, again.retry]).toEqual([0, 1]);
  });

  it('sends nothing for any other op, or a dispatch it cannot read', () => {
    expect(encodeMove('line/v1', 'UTC', ident, { cmdId: 'c', op: Machines.OP.CANCEL, args: {} }, new SentMoves())).toEqual([]);
    expect(encodeMove('line/v1', 'UTC', ident, dispatch(GANTRY_MOVE.UNLOAD, { jobId: undefined }), new SentMoves())).toEqual([]);
  });
});

describe('SentMoves', () => {
  it('forgets the oldest command past its limit', () => {
    const sent = new SentMoves(2);
    sent.note('m-1', 'c-1');
    sent.note('m-2', 'c-2');
    sent.note('m-3', 'c-3');
    expect([sent.cmdOf('m-1'), sent.cmdOf('m-2'), sent.cmdOf('m-3')]).toEqual([undefined, 'c-2', 'c-3']);
    expect(sent.cmdOf(undefined)).toBeUndefined();
  });
});
