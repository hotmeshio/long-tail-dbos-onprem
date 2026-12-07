import { Machines } from '@hotmeshio/long-tail';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GANTRY_EVENT, GANTRY_FAIL, GANTRY_OP, LOG_EVENTS } from '../../../../src/modules/constants';
import { makeGantryHarness as rig } from '../../../helpers/gantry-harness';

const { CHANNEL, REPLY_STATUS } = Machines;
const SWAP = { printer: 'p1s-02', plateSerial: 'PL-7' };

afterEach(() => vi.restoreAllMocks());

describe('MockGantry swap-plate', () => {
  it('lifts the plate off and sets a blank one in one visit, and names the new plate', async () => {
    const { entered, send, settle, replies, milestones } = await rig();
    const cmdId = send(GANTRY_OP.SWAP_PLATE, SWAP);
    await settle();
    expect(replies()).toEqual([
      { cmdId, status: REPLY_STATUS.ACCEPTED, reason: 'swap-plate at p1s-02', preparing: true },
      { cmdId, status: REPLY_STATUS.COMPLETED, reason: 'swap-plate PL-7 at p1s-02 done', data: { plateSerial: 'PL-NEW' } },
    ]);
    expect(milestones()).toEqual([
      { event_code: GANTRY_EVENT.PLATE_PICKED, event_sequence: 1, printer: 'p1s-02', plateSerial: 'PL-7' },
      { event_code: GANTRY_EVENT.PLATE_ON_CONVEYOR, event_sequence: 2, printer: 'p1s-02', plateSerial: 'PL-7' },
      { event_code: GANTRY_EVENT.BLANK_PLATE_PLACED, event_sequence: 3, printer: 'p1s-02', plateSerial: 'PL-NEW' },
    ]);
    expect(entered).toEqual(['PL-7']);
  });

  it('reloads when reload is true, and counts the visit as one move', async () => {
    const { heard, send, settle, replies } = await rig();
    send(GANTRY_OP.SWAP_PLATE, { ...SWAP, reload: true });
    await settle();
    expect(replies()[1].data).toEqual({ plateSerial: 'PL-NEW' });
    expect(heard.filter((h) => h.channel === CHANNEL.SNAPSHOT).at(-1)?.body).toMatchObject({ cycles: 1 });
  });

  it('leaves the bed bare when reload is false', async () => {
    const { entered, send, settle, replies, milestones } = await rig();
    const cmdId = send(GANTRY_OP.SWAP_PLATE, { ...SWAP, reload: false });
    await settle();
    expect(replies()[1]).toEqual({ cmdId, status: REPLY_STATUS.COMPLETED, reason: 'swap-plate PL-7 at p1s-02 done' });
    expect(milestones().map((body) => body.event_code)).toEqual([GANTRY_EVENT.PLATE_PICKED, GANTRY_EVENT.PLATE_ON_CONVEYOR]);
    expect(entered).toEqual(['PL-7']);
  });

  it('refuses a swap with no plate', async () => {
    const { send, settle, replies } = await rig();
    send(GANTRY_OP.SWAP_PLATE, { printer: 'p1s-02' });
    await settle();
    expect(replies()).toEqual([expect.objectContaining({ status: REPLY_STATUS.REFUSED, reason: 'swap-plate needs printer and plateSerial' })]);
  });
});

describe('MockGantry with no part on the bed', () => {
  it('fails the pickup with a code, moves no plate, then finds the next one', async () => {
    const { gantry, entered, logged, send, settle, replies, milestones } = await rig({ emptyBeds: 1 });
    const cmdId = send(GANTRY_OP.SWAP_PLATE, SWAP);
    await settle();
    expect(replies()).toEqual([
      { cmdId, status: REPLY_STATUS.ACCEPTED, reason: 'swap-plate at p1s-02', preparing: true },
      { cmdId, status: REPLY_STATUS.FAILED, reason: 'no part on the bed at p1s-02', code: GANTRY_FAIL.NO_PART_ON_BED },
    ]);
    expect(milestones()).toEqual([]);
    expect(entered).toEqual([]);
    expect(gantry.position).toBe('p1s-02');
    expect(logged.contexts(LOG_EVENTS.GANTRY_MOVE_FAILED)).toEqual([{ op: GANTRY_OP.SWAP_PLATE, printer: 'p1s-02', reason: GANTRY_FAIL.NO_PART_ON_BED }]);

    send(GANTRY_OP.UNLOAD_PLATE, SWAP);
    await settle();
    expect(replies().at(-1)).toMatchObject({ status: REPLY_STATUS.COMPLETED });
    expect(entered).toEqual(['PL-7']);
  });

  it('sets a blank plate all the same: a load picks nothing up', async () => {
    const { send, settle, replies } = await rig({ emptyBeds: 1 });
    send(GANTRY_OP.LOAD_PLATE, { printer: 'p1s-01' });
    await settle();
    expect(replies().at(-1)).toMatchObject({ status: REPLY_STATUS.COMPLETED, data: { plateSerial: 'PL-NEW' } });
  });
});

describe('MockGantry ready_for_work', () => {
  it('reports itself ready when it comes online', async () => {
    const { readies } = await rig();
    expect(readies()).toEqual([{ ready: true, position: null }]);
  });

  it('reports itself ready once, after the last of its queued moves', async () => {
    const { send, settle, readies } = await rig();
    send(GANTRY_OP.LOAD_PLATE, { printer: 'p1s-01' });
    send(GANTRY_OP.LOAD_PLATE, { printer: 'p1s-02' });
    await settle();
    expect(readies()).toEqual([{ ready: true, position: null }, { ready: true, position: 'p1s-02' }]);
  });

  it('reports itself ready after a pickup that failed', async () => {
    const { send, settle, readies } = await rig({ emptyBeds: 1 });
    send(GANTRY_OP.UNLOAD_PLATE, SWAP);
    await settle();
    expect(readies().at(-1)).toEqual({ ready: true, position: 'p1s-02' });
  });
});

describe('MockGantry comm-check', () => {
  it('answers at once that it is ready, with where it last stopped', async () => {
    const { send, settle, replies } = await rig();
    send(GANTRY_OP.LOAD_PLATE, { printer: 'p1s-03' });
    await settle();
    const cmdId = send(GANTRY_OP.COMM_CHECK, {});
    await settle();
    expect(replies().at(-1)).toEqual({ cmdId, status: REPLY_STATUS.ACCEPTED, reason: 'the gantry is ready', data: { ready: true, position: 'p1s-03' } });
  });

  it('answers that it is at work while a move runs', async () => {
    const { send, settle, replies } = await rig({ cycleMs: 40 });
    send(GANTRY_OP.LOAD_PLATE, { printer: 'p1s-01' });
    const cmdId = send(GANTRY_OP.COMM_CHECK, {});
    await settle();
    expect(replies().find((body) => body.cmdId === cmdId)).toMatchObject({ reason: 'the gantry is at work', data: { ready: false } });
  });

  it('answers through refusals: a check is not a move', async () => {
    const { send, settle, replies } = await rig({ refuses: 1 });
    send(GANTRY_OP.COMM_CHECK, {});
    await settle();
    expect(replies()[0]).toMatchObject({ status: REPLY_STATUS.ACCEPTED });
  });
});
