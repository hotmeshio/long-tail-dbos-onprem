import { Machines } from '@hotmeshio/long-tail';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GANTRY_EVENT, GANTRY_OP, LOG_EVENTS } from '../../../../src/modules/constants';
import { makeGantryHarness } from '../../../helpers/gantry-harness';

const { CHANNEL, OP, REPLY_STATUS } = Machines;
const rig = makeGantryHarness;

afterEach(() => vi.restoreAllMocks());

describe('MockGantry', () => {
  it('takes an unload at once, answers again when the plate is down, and sets the plate on the conveyor', async () => {
    const { gantry, entered, send, settle, replies } = await rig();
    const cmdId = send(GANTRY_OP.UNLOAD_PLATE, { printer: 'p1s-02', plateSerial: 'PL-7' });
    await settle();
    expect(replies()).toEqual([
      { cmdId, status: REPLY_STATUS.ACCEPTED, reason: 'unload-plate at p1s-02', preparing: true },
      { cmdId, status: REPLY_STATUS.COMPLETED, reason: 'unload-plate PL-7 at p1s-02 done' },
    ]);
    expect(entered).toEqual(['PL-7']);
    expect(gantry.position).toBe('p1s-02');
  });

  it('loads a blank plate and says which one', async () => {
    const { entered, send, settle, replies } = await rig();
    const cmdId = send(GANTRY_OP.LOAD_PLATE, { printer: 'p1s-01' });
    await settle();
    expect(replies()[1]).toEqual({ cmdId, status: REPLY_STATUS.COMPLETED, reason: 'load-plate PL-NEW at p1s-01 done', data: { plateSerial: 'PL-NEW' } });
    expect(entered).toEqual([]);
  });

  it('reports each milestone of a move, in order, with the printer and the plate', async () => {
    const { send, settle, milestones } = await rig();
    send(GANTRY_OP.UNLOAD_PLATE, { printer: 'p1s-02', plateSerial: 'PL-7' });
    await settle();
    send(GANTRY_OP.LOAD_PLATE, { printer: 'p1s-02' });
    await settle();
    expect(milestones()).toEqual([
      { event_code: GANTRY_EVENT.PLATE_PICKED, event_sequence: 1, printer: 'p1s-02', plateSerial: 'PL-7' },
      { event_code: GANTRY_EVENT.PLATE_ON_CONVEYOR, event_sequence: 2, printer: 'p1s-02', plateSerial: 'PL-7' },
      { event_code: GANTRY_EVENT.BLANK_PLATE_PLACED, event_sequence: 1, printer: 'p1s-02', plateSerial: 'PL-NEW' },
    ]);
  });

  it('queues a move asked for while another runs, and takes the next one at once', async () => {
    const { send, settle, replies } = await rig();
    send(GANTRY_OP.LOAD_PLATE, { printer: 'p1s-01' });
    send(GANTRY_OP.LOAD_PLATE, { printer: 'p1s-02' });
    await settle();
    send(GANTRY_OP.LOAD_PLATE, { printer: 'p1s-03' });
    await settle();
    const accepted = replies().filter((body) => body.status === REPLY_STATUS.ACCEPTED).map((body) => body.reason);
    expect(accepted).toEqual(['load-plate at p1s-01', 'load-plate at p1s-02 queued', 'load-plate at p1s-03']);
  });

  it('mints a serial of its own for each blank plate', async () => {
    const { send, settle, replies } = await rig({ mintPlate: undefined });
    send(GANTRY_OP.LOAD_PLATE, { printer: 'p1s-01' });
    send(GANTRY_OP.LOAD_PLATE, { printer: 'p1s-02' });
    await settle();
    const serials = replies().filter((body) => body.data).map((body) => body.data.plateSerial);
    expect(serials).toEqual([expect.stringMatching(/^PL-[0-9A-F]{6}$/), expect.stringMatching(/^PL-[0-9A-F]{6}$/)]);
    expect(serials[0]).not.toBe(serials[1]);
  });

  it('reports no job events and counts each move', async () => {
    const { heard, send, settle } = await rig();
    send(GANTRY_OP.LOAD_PLATE, { printer: 'p1s-01' });
    await settle();
    expect(heard.filter((h) => h.channel === CHANNEL.JOB)).toEqual([]);
    expect(heard.filter((h) => h.channel === CHANNEL.SNAPSHOT).at(-1)?.body).toMatchObject({ jobs: [], cycles: 1 });
  });

  it('refuses its first moves when told to, then takes the next', async () => {
    const { logged, send, settle, replies } = await rig({ refuses: 1 });
    send(GANTRY_OP.LOAD_PLATE, { printer: 'p1s-01' });
    send(GANTRY_OP.LOAD_PLATE, { printer: 'p1s-01' });
    await settle();
    expect(replies().map((body) => body.status)).toEqual([REPLY_STATUS.REFUSED, REPLY_STATUS.ACCEPTED, REPLY_STATUS.COMPLETED]);
    expect(replies()[0].reason).toBe('load-plate at p1s-01 refused');
    expect(logged.contexts(LOG_EVENTS.GANTRY_MOVE_FAILED)).toEqual([{ op: GANTRY_OP.LOAD_PLATE, printer: 'p1s-01', reason: 'refused' }]);
  });

  it('refuses a move with no printer or an unload with no plate', async () => {
    const { send, settle, replies } = await rig();
    send(GANTRY_OP.LOAD_PLATE, {});
    send(GANTRY_OP.UNLOAD_PLATE, { printer: 'p1s-01' });
    await settle();
    expect(replies().map((body) => body.reason)).toEqual(['load-plate needs printer', 'unload-plate needs printer and plateSerial']);
  });

  it('refuses a dispatch', async () => {
    const { send, settle, replies } = await rig();
    send(OP.DISPATCH, { jobId: 'J-1' });
    await settle();
    expect(replies()[0]).toMatchObject({ status: REPLY_STATUS.REFUSED, reason: 'the gantry moves plates; ask it to unload-plate, load-plate or swap-plate' });
  });
});
