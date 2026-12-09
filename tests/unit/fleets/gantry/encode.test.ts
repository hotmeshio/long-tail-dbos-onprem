import { Machines } from '@hotmeshio/long-tail';
import { describe, expect, it } from 'vitest';

import { PLATE_TRANSFER, SentMoves, encodeMove, moveFields } from '../../../../src/fleets/gantry/encode';
import { MESSAGE, stableMessageId } from '../../../../src/fleets/spec';
import { GANTRY_MOVE } from '../../../../src/modules/constants';
import { floorFleet } from '../../../helpers/station-harness';

const fleet = floorFleet('gantry');
const ident = Machines.identOf(fleet, 'gantry-01');
const dispatch = (action: string, extra: Record<string, unknown> = {}) => ({
  cmdId: 'cmd-1',
  op: Machines.OP.DISPATCH,
  issuedAt: '2026-12-09T15:00:00.000Z',
  args: {
    jobId: 'job-1',
    units: [{ unitId: 'A-1042-1', carrierId: 'PL-7' }],
    expiresAt: '2026-12-09T15:05:00.000Z',
    parameters: { action, targetMachineId: 'PRN-002', plateType: 'textured-pei' },
    ...extra,
  },
});

describe('moveFields', () => {
  it('reads one action from the dispatch of a gantry handoff', () => {
    expect(moveFields(dispatch(GANTRY_MOVE.SWAP))).toEqual({
      process_job_id: 'job-1', process_type: PLATE_TRANSFER, action: GANTRY_MOVE.SWAP, target_machine_id: 'PRN-002',
      plate_type: 'textured-pei', product_id: 'A-1042-1', expected_carrier_id: 'PL-7', expires_at: '2026-12-09T15:05:00.000Z',
    });
  });

  it('names no unit and no plate for a load', () => {
    expect(moveFields(dispatch(GANTRY_MOVE.LOAD))).toMatchObject({ action: GANTRY_MOVE.LOAD, product_id: null, expected_carrier_id: null });
  });

  it('reads nothing without a printer to go to', () => {
    expect(moveFields(dispatch(GANTRY_MOVE.SWAP, { parameters: { action: GANTRY_MOVE.SWAP } }))).toBeNull();
  });
});

describe('encodeMove', () => {
  it('sends a dispatch as process_job_create on the commands topic, under a message id from its command id', () => {
    const sent = new SentMoves();
    const [wire] = encodeMove('line/v1', 'America/Chicago', ident, dispatch(GANTRY_MOVE.SWAP), sent);
    const message = JSON.parse(wire.payload);
    expect(wire.topic).toBe('line/v1/site-1/gantry/host-eqp/gantry-01/commands');
    expect(message).toMatchObject({
      message_name: MESSAGE.PROCESS_JOB_CREATE, command_id: 'cmd-1', is_retry: false, ts: '2026-12-09T15:00:00.000Z',
      process_job_id: 'job-1', action: GANTRY_MOVE.SWAP, target_machine_id: 'PRN-002',
    });
    expect(message.message_id).toBe(stableMessageId('cmd-1', MESSAGE.PROCESS_JOB_CREATE));
    expect(sent.cmdOf(message.message_id)).toBe('cmd-1');
  });

  it('keeps the message id on a resend and says it is a retry', () => {
    const first = JSON.parse(encodeMove('line/v1', 'UTC', ident, dispatch(GANTRY_MOVE.SWAP), new SentMoves())[0].payload);
    const again = JSON.parse(encodeMove('line/v1', 'UTC', ident, { ...dispatch(GANTRY_MOVE.SWAP), retry: true }, new SentMoves())[0].payload);
    expect(again.message_id).toBe(first.message_id);
    expect(again.is_retry).toBe(true);
  });

  it('sends nothing for any other op, or a dispatch it cannot read', () => {
    expect(encodeMove('line/v1', 'UTC', ident, { cmdId: 'c', op: Machines.OP.CANCEL, args: {} }, new SentMoves())).toEqual([]);
    expect(encodeMove('line/v1', 'UTC', ident, dispatch(GANTRY_MOVE.SWAP, { jobId: undefined }), new SentMoves())).toEqual([]);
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
