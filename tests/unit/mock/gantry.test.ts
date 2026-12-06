import { Machines } from '@hotmeshio/long-tail';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Floor } from '../../../mock/floor';
import { MockGantry, type GantrySettings } from '../../../mock/gantry';
import { FLEET, GANTRY_OP, LOG_EVENTS, PROCESS } from '../../../src/modules/constants';
import { spyOnLog } from '../../helpers/log-spy';
import { floorFleet } from '../../helpers/station-harness';

const { CHANNEL, OP, REPLY_STATUS } = Machines;
const ROOT = 'line/v1';

async function rig(settings: Partial<GantrySettings> = {}) {
  const logged = spyOnLog();
  const broker = new Machines.MemoryBroker();
  const fleet = floorFleet(FLEET.GANTRY);
  const floor = new Floor();
  const entered: string[] = [];
  floor.join(PROCESS.EDGING, (carrierId) => entered.push(carrierId));
  const gantry = new MockGantry(fleet.machines[0], fleet, new Machines.MemoryMachineLink(broker), {
    topicRoot: ROOT, cycleMs: 2, heartbeats: false, mintPlate: () => 'PL-NEW', ...settings,
  }, floor);
  const heard: Array<{ channel: string; body: Record<string, any> }> = [];
  const topic = (channel: string) => Machines.machineTopic(ROOT, gantry.ident, channel);
  broker.connect('observer');
  broker.subscribe('observer', Machines.lineFilter(ROOT, fleet.siteId, fleet.fleetId), (msg) => {
    heard.push({ channel: msg.topic.slice(topic('').length), body: JSON.parse(msg.payload).body });
  });
  await gantry.start();
  let sent = 0;
  const send = (op: string, args: Record<string, unknown>, cmdId = `c-${sent++}`) => {
    broker.publish(topic(CHANNEL.CMD), JSON.stringify(Machines.buildEnvelope(gantry.ident, { cmdId, op, args })));
    return cmdId;
  };
  const settle = async () => { await new Promise((r) => setTimeout(r, 20)); await gantry.idle(); };
  const replies = () => heard.filter((h) => h.channel === CHANNEL.REPLY).map((h) => h.body);
  return { gantry, heard, entered, logged, send, settle, replies };
}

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
    expect(replies()[0]).toMatchObject({ status: REPLY_STATUS.REFUSED, reason: 'the gantry moves plates; ask it to unload-plate or load-plate' });
  });
});
