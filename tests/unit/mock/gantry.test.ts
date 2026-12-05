import { Machines } from '@hotmeshio/long-tail';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolve } from 'node:path';

import { MockGantry } from '../../../mock/gantry';
import { GANTRY_OP } from '../../../src/modules/constants';
import { spyOnLog } from '../../helpers/log-spy';

const { CHANNEL, JOB_EVENT, OP, REPLY_STATUS } = Machines;
const ROOT = 'line/v1';

async function rig() {
  spyOnLog();
  const broker = new Machines.MemoryBroker();
  const fleet = Machines.loadFleet(resolve(__dirname, '../../../fleets/cell.json'));
  const gantry = new MockGantry(fleet.machines[0], fleet, new Machines.MemoryMachineLink(broker), { topicRoot: ROOT, cycleMs: 2, heartbeats: false });
  const heard: Array<{ channel: string; body: Record<string, any> }> = [];
  const topic = (channel: string) => Machines.machineTopic(ROOT, gantry.ident, channel);
  broker.connect('observer');
  broker.subscribe('observer', Machines.lineFilter(ROOT, fleet.siteId, fleet.fleetId), (msg) => {
    const channel = [...Object.values(CHANNEL)].find((c) => msg.topic === topic(c));
    if (channel) heard.push({ channel, body: JSON.parse(msg.payload).body });
  });
  await gantry.start();
  const send = (op: string, args: Record<string, unknown>, cmdId = `c-${heard.length}`) => {
    broker.publish(topic(CHANNEL.CMD), JSON.stringify(Machines.buildEnvelope(gantry.ident, { cmdId, op, args })));
    return cmdId;
  };
  const settle = async () => { await new Promise((r) => setTimeout(r, 20)); await gantry.idle(); };
  return { gantry, heard, send, settle };
}

afterEach(() => vi.restoreAllMocks());

describe('MockGantry', () => {
  it('takes a move at once, reports it as a job, and answers again when the plate is down', async () => {
    const { gantry, heard, send, settle } = await rig();
    const cmdId = send(GANTRY_OP.UNLOAD_PLATE, { printer: 'p1s-02', plateId: 'PL-7' });
    await settle();
    const replies = heard.filter((h) => h.channel === CHANNEL.REPLY).map((h) => h.body);
    expect(replies).toEqual([
      expect.objectContaining({ cmdId, status: REPLY_STATUS.ACCEPTED, preparing: true }),
      expect.objectContaining({ cmdId, status: REPLY_STATUS.COMPLETED, reason: 'unload-plate PL-7 done' }),
    ]);
    const events = heard.filter((h) => h.channel === CHANNEL.JOB).map((h) => `${h.body.event} ${h.body.unitId}`);
    expect(events).toEqual([`${JOB_EVENT.STARTED} PL-7`, `${JOB_EVENT.FINISHED} PL-7`]);
    await gantry.stop();
  });

  it('refuses a move without a printer and plate, a dispatch, and an op it does not have', async () => {
    const { gantry, heard, send, settle } = await rig();
    send(GANTRY_OP.LOAD_PLATE, { printer: 'p1s-02' });
    send(OP.DISPATCH, { jobId: 'j' });
    send('spin', {});
    await settle();
    expect(heard.filter((h) => h.channel === CHANNEL.REPLY).map((h) => h.body.status)).toEqual([REPLY_STATUS.REFUSED, REPLY_STATUS.REFUSED, REPLY_STATUS.REFUSED]);
    await gantry.stop();
  });
});
