import { Machines } from '@hotmeshio/long-tail';
import { describe, expect, it } from 'vitest';

import { SentMoves, encodeMove, nestPlates } from '../../../../src/fleets/gantry/encode';
import { MESSAGE, stableMessageId } from '../../../../src/fleets/spec';
import { GANTRY_MOVE } from '../../../../src/modules/constants';
import { GANTRY_UUID } from '../../../../src/floor/tutorial-floor';
import { keysOf, specKeysOf } from '../../../fixtures/spec-keys';
import { floorFleet, wireIdentOf } from '../../../helpers/station-harness';

const ident = wireIdentOf(floorFleet('gantry'), 'gantry-01');
const ACTION_ID = '5b0c2a91-6f3e-5d11-8a2b-0c9d8e7f6a51';
const PRINT = 'twin-p1s-02-3-printing~A-1042-1';
const ask = (op: string, args: Record<string, unknown> = {}) => ({ cmdId: 'cmd-ask', op, args: { ...args, expiresAt: '2026-12-18T15:02:00.000Z' }, issuedAt: '2026-12-18T15:00:00.000Z' });
const unload = (action: string) => ({
  cmdId: 'cmd-1', op: Machines.OP.DISPATCH,
  args: {
    jobId: ACTION_ID, units: [{ unitId: ACTION_ID, carrierId: 'PL-7' }],
    parameters: { action, printerId: 'p-1', printerLocation: 'line-01-P02', cubby: { row: 0, column: 0, side: 1 }, plateType: 'textured-pei', printJobId: action === GANTRY_MOVE.LOAD ? null : PRINT },
  },
});

describe('encodeMove: the state request and restore', () => {
  it('asks the gantry for its state, with nothing but the envelope, and finds the command again by its message id', () => {
    const sent = new SentMoves();
    const [wire] = encodeMove('line/v1', 'UTC', ident, ask(MESSAGE.REQUEST_GANTRY_STATE), sent);
    const message = JSON.parse(wire.payload);
    expect(wire.topic).toBe(`line/v1/site-1/line-01/host-eqp/${GANTRY_UUID}/commands`);
    expect(keysOf(message)).toEqual(specKeysOf(MESSAGE.REQUEST_GANTRY_STATE));
    expect(message.message_id).toBe(stableMessageId('cmd-ask', MESSAGE.REQUEST_GANTRY_STATE));
    expect(sent.cmdOf(message.message_id)).toBe('cmd-ask');
  });

  it('restores the printed plates the site recorded in the nest, each with its ids or null', () => {
    const nest = [
      { carrier_id: 'PL-7', action_id: ACTION_ID, process_job_id: PRINT, product_id: 'A-1042-1', printer: 'line-01-P02' },
      { carrier_id: 'PL-8' },
      { action_id: 'no-plate' },
    ];
    const [wire] = encodeMove('line/v1', 'UTC', ident, ask(MESSAGE.RESTORE_GANTRY_STATE, { nest }), new SentMoves());
    const message = JSON.parse(wire.payload);
    expect(keysOf(message)).toEqual(specKeysOf(MESSAGE.RESTORE_GANTRY_STATE));
    expect(message.nest).toEqual([
      { carrier_id: 'PL-7', action_id: ACTION_ID, process_job_id: PRINT, product_id: 'A-1042-1' },
      { carrier_id: 'PL-8', action_id: null, process_job_id: null, product_id: null },
    ]);
    expect(nestPlates(undefined)).toEqual([]);
  });

  it("remembers each unload's finished print, so its exit finds the action; a load's need is not a print", () => {
    const sent = new SentMoves();
    encodeMove('line/v1', 'UTC', ident, unload(GANTRY_MOVE.UNLOAD), sent);
    expect(sent.actionOf(PRINT)).toBe(ACTION_ID);
    const loads = new SentMoves();
    encodeMove('line/v1', 'UTC', ident, unload(GANTRY_MOVE.LOAD), loads);
    expect(loads.actionOf(ACTION_ID)).toBeUndefined();
    expect(sent.actionOf(undefined)).toBeUndefined();
  });

  it('forgets the oldest print past its limit', () => {
    const sent = new SentMoves(1);
    sent.noteJob('job-1', 'a-1');
    sent.noteJob('job-2', 'a-2');
    expect([sent.actionOf('job-1'), sent.actionOf('job-2')]).toEqual([undefined, 'a-2']);
  });
});
