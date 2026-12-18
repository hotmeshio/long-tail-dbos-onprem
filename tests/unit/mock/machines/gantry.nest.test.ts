import { afterEach, describe, expect, it, vi } from 'vitest';

import { ACTION_TYPE } from '../../../../src/fleets/gantry/encode';
import { ACK_RESULT, MESSAGE } from '../../../../src/fleets/spec';
import { GANTRY_MOVE } from '../../../../src/modules/constants';
import { makeGantryHarness as rig, type GantryHarness } from '../../../helpers/gantry-harness';

afterEach(() => vi.restoreAllMocks());

const { SCHEDULE_GANTRY_ACK: ACK, PRODUCT_UNLOAD: UNLOAD, PRODUCT_PLACED: PLACED, PRODUCT_EXIT: EXIT, GANTRY_AUTO_START: REFILL, GANTRY_AUTO_COMPLETE: REFILLED } = MESSAGE;

/** Harvests from printers 1 to `count`, all sent at once, as printers that finished together. */
function harvests(h: GantryHarness, count: number, from = 1): Array<Record<string, any>> {
  return Array.from({ length: count }, (_, i) => {
    const n = from + i;
    return h.sendMove({ printer: `PRN-00${n}`, unitId: `U-${n}`, carrierId: `PL-${n}` }, `cmd-${n}`);
  });
}

describe('MockGantry: a nest of six, refilled to five blanks', () => {
  it('takes six harvests at once: acks each, swaps five, leaves the sixth bed bare, and lets nothing out until the nest is released', async () => {
    const h = await rig();
    const sent = harvests(h, 6);
    await h.settle();
    expect(h.names()).toEqual([...Array(6).fill(ACK), ...Array(5).fill([UNLOAD, PLACED]).flat(), UNLOAD]);
    expect(h.acks().map((ack) => [ack.action_id, ack.result])).toEqual(sent.map((s) => [s.action_id, ACK_RESULT.ACCEPTED]));
    expect(h.events(PLACED).map((placed) => [placed.unloaded_carrier_id, placed.carrier_id])).toEqual([
      ['PL-1', 'PL-B1'], ['PL-2', 'PL-B2'], ['PL-3', 'PL-B3'], ['PL-4', 'PL-B4'], ['PL-5', 'PL-B5'],
    ]);
    expect(h.events(UNLOAD).at(-1)).toMatchObject({ action_id: sent[5].action_id, carrier_id: 'PL-6', action_type: ACTION_TYPE.UNLOAD });
    expect(h.entered).toEqual([]);
  });

  it('loads the bare printer only after releasing the full nest, in the order the plates came off, and refilling', async () => {
    const h = await rig();
    harvests(h, 6);
    const load = h.sendMove({ move: GANTRY_MOVE.LOAD, printer: 'PRN-006', unitId: 'U-6', carrierId: null }, 'cmd-load');
    await h.settle();
    expect(h.names().slice(7 + 11)).toEqual([...Array(6).fill(EXIT), REFILL, REFILLED, PLACED]);
    expect(h.events(EXIT).map((exit) => [exit.carrier_id, exit.product_id])).toEqual([1, 2, 3, 4, 5, 6].map((n) => [`PL-${n}`, `U-${n}`]));
    expect(h.events(REFILLED)[0]).toMatchObject({ refill_reason: 'empty', quantity: 5 });
    expect(h.events(PLACED).at(-1)).toMatchObject({ action_id: load.action_id, action_type: ACTION_TYPE.LOAD, carrier_id: 'PL-B6' });
    expect(h.entered).toEqual(['PL-1', 'PL-2', 'PL-3', 'PL-4', 'PL-5', 'PL-6']);
  });

  it('releases a full nest before a seventh harvest, which then swaps on a fresh blank', async () => {
    const h = await rig();
    const sent = harvests(h, 7);
    await h.settle();
    const names = h.names();
    expect(names.slice(names.indexOf(EXIT) - 1, names.indexOf(EXIT))).toEqual([UNLOAD]);
    expect(h.events(EXIT)).toHaveLength(6);
    expect(h.events(REFILLED)[0]).toMatchObject({ refill_reason: 'full' });
    expect(names.slice(-2)).toEqual([UNLOAD, PLACED]);
    expect(h.events(PLACED).at(-1)).toMatchObject({ action_id: sent[6].action_id, unloaded_carrier_id: 'PL-7', carrier_id: 'PL-B6' });
  });

  it('runs a repeated request only once though the first is still queued', async () => {
    const h = await rig();
    harvests(h, 2);
    h.sendMove({ printer: 'PRN-002', unitId: 'U-2', carrierId: 'PL-2' }, 'cmd-2', 2);
    await h.settle();
    expect(h.acks()).toHaveLength(3);
    expect(h.events(UNLOAD)).toHaveLength(2);
  });

  it('with a smaller nest, leaves the third harvest bare and releases when idle', async () => {
    const h = await rig({ slots: 3, blanksAfterRefill: 2, releaseIdleMs: 15 });
    harvests(h, 3);
    await h.settle();
    expect(h.events(UNLOAD).map((unload) => unload.action_type)).toEqual([ACTION_TYPE.SWAP, ACTION_TYPE.SWAP, ACTION_TYPE.UNLOAD]);
    await new Promise((done) => setTimeout(done, 40));
    await h.settle();
    expect(h.events(EXIT).map((exit) => exit.carrier_id)).toEqual(['PL-1', 'PL-2', 'PL-3']);
    expect(h.events(REFILLED)[0]).toMatchObject({ refill_reason: 'idle', quantity: 2 });
  });
});
