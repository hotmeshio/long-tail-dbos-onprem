import { Machines } from '@hotmeshio/long-tail';
import { describe, expect, it } from 'vitest';

import { PLATE_TRANSFER, SentMoves, encodeMove, moveFields } from '../../../../src/fleets/gantry/encode';
import { MESSAGE, stableMessageId } from '../../../../src/fleets/spec';
import { GANTRY_MOVE } from '../../../../src/modules/constants';
import { keysOf, specKeysOf } from '../../../fixtures/spec-keys';
import { floorFleet } from '../../../helpers/station-harness';

const fleet = floorFleet('gantry');
const ident = Machines.identOf(fleet, 'gantry-01');
const dispatch = (action: string, extra: Record<string, unknown> = {}) => ({
  cmdId: 'cmd-1',
  op: Machines.OP.DISPATCH,
  issuedAt: '2026-12-09T15:00:00.000Z',
  args: {
    jobId: 'job-1',
    orderRef: 'A-1042-1',
    recipe: { id: 'move-plate', version: '1' },
    units: [{ unitId: 'A-1042-1', carrierId: 'PL-7' }],
    expiresAt: '2026-12-09T15:05:00.000Z',
    parameters: { action, targetMachineId: 'PRN-002', printerPosition: 2, plateType: 'textured-pei' },
    ...extra,
  },
});

describe('moveFields', () => {
  it('reads one action from the dispatch of a gantry handoff, in the spec\'s job shape', () => {
    expect(moveFields(dispatch(GANTRY_MOVE.UNLOAD))).toEqual({
      process_job_id: 'job-1',
      process_type: PLATE_TRANSFER,
      processing_mode: 'PROCESS',
      recipe: {
        recipe_id: 'move-plate',
        recipe_version: '1',
        process_parameters: { action: GANTRY_MOVE.UNLOAD, target_machine_id: 'PRN-002', printer_position: 2, plate_type: 'textured-pei' },
        artifacts: [],
      },
      units: [{ product_id: 'A-1042-1', work_order_id: 'A-1042-1', carrier_id: 'PL-7', nest_id: 'gripper' }],
    });
  });

  it('sends no expiry: the spec has none', () => {
    expect(moveFields(dispatch(GANTRY_MOVE.UNLOAD))).not.toHaveProperty('expires_at');
  });

  it('names the job as the unit and expects no plate for a load', () => {
    const load = moveFields(dispatch(GANTRY_MOVE.LOAD));
    expect(load?.recipe.process_parameters.action).toBe(GANTRY_MOVE.LOAD);
    expect(load?.units).toEqual([{ product_id: 'job-1', work_order_id: 'A-1042-1', carrier_id: null, nest_id: 'gripper' }]);
  });

  it('defaults the recipe and work order when the dispatch names neither', () => {
    const bare = moveFields(dispatch(GANTRY_MOVE.UNLOAD, { recipe: undefined, orderRef: undefined }));
    expect(bare?.recipe).toMatchObject({ recipe_id: 'move-plate', recipe_version: '1' });
    expect(bare?.units[0].work_order_id).toBe('A-1042-1');
  });

  it('reads nothing without a printer to go to', () => {
    expect(moveFields(dispatch(GANTRY_MOVE.UNLOAD, { parameters: { action: GANTRY_MOVE.UNLOAD } }))).toBeNull();
  });
});

describe('encodeMove', () => {
  it('sends a dispatch as process_job_create on the commands topic, under a message id from its command id', () => {
    const sent = new SentMoves();
    const [wire] = encodeMove('line/v1', 'America/Chicago', ident, dispatch(GANTRY_MOVE.UNLOAD), sent);
    const message = JSON.parse(wire.payload);
    expect(wire.topic).toBe('line/v1/site-1/gantry/host-eqp/gantry-01/commands');
    expect(keysOf(message)).toEqual(specKeysOf(MESSAGE.PROCESS_JOB_CREATE));
    expect(message).toMatchObject({
      message_name: MESSAGE.PROCESS_JOB_CREATE, schema_version: '1.2', command_id: 'cmd-1', retry: 0, ts: '2026-12-09T15:00:00.000Z',
      process_job_id: 'job-1', process_type: PLATE_TRANSFER, recipe: { process_parameters: { action: GANTRY_MOVE.UNLOAD, target_machine_id: 'PRN-002' } },
    });
    expect(message.message_id).toBe(stableMessageId('cmd-1', MESSAGE.PROCESS_JOB_CREATE));
    expect(sent.cmdOf(message.message_id)).toBe('cmd-1');
  });

  it('keeps the message id on a resend and counts it in retry', () => {
    const first = JSON.parse(encodeMove('line/v1', 'UTC', ident, dispatch(GANTRY_MOVE.UNLOAD), new SentMoves())[0].payload);
    const again = JSON.parse(encodeMove('line/v1', 'UTC', ident, { ...dispatch(GANTRY_MOVE.UNLOAD), attempt: 2, retry: true }, new SentMoves())[0].payload);
    expect(again.message_id).toBe(first.message_id);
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
