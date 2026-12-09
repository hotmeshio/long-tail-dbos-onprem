import { Machines, type FleetDef } from '@hotmeshio/long-tail';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MockMachine, type Reply } from '../../../../mock/machines/machine';
import { LOG_EVENTS } from '../../../../src/modules/constants';
import { spyOnLog } from '../../../helpers/log-spy';

const { CHANNEL, MODE, OP, REPLY_STATUS } = Machines;
const ROOT = 'line/v1';
const PING = 'ping';

/** The smallest machine: it refuses dispatch and answers a ping of its own. */
class PingMachine extends MockMachine {
  protected async dispatch(): Promise<Reply> {
    return { status: REPLY_STATUS.REFUSED, reason: 'takes no jobs' };
  }

  protected command(op: string): Promise<Reply> | null {
    return op === PING ? Promise.resolve({ status: REPLY_STATUS.ACCEPTED, reason: 'pong' }) : null;
  }
}

const fleet: FleetDef = {
  siteId: 'site-1', fleetId: 'bench',
  machines: [{ machineId: 'bench-01', role: 'bench', process: 'move', cycleSec: 1, rejectReason: 'NO', carrier: 'none', changeoverSec: 0, materials: [], measurements: [], faults: {}, recipes: {} }],
} as unknown as FleetDef;

async function makeRig() {
  spyOnLog();
  const broker = new Machines.MemoryBroker();
  const machine = new PingMachine(fleet.machines[0], fleet, new Machines.MemoryMachineLink(broker), { topicRoot: ROOT, cycleMs: 2, heartbeats: false }, {
    online: LOG_EVENTS.GANTRY_ONLINE, queued: LOG_EVENTS.GANTRY_MOVE_STARTED, done: LOG_EVENTS.GANTRY_MOVE_DONE, failed: LOG_EVENTS.GANTRY_MOVE_FAILED,
  });
  const heard: Array<{ channel: string; body: Record<string, any> }> = [];
  const topic = (channel: string) => Machines.machineTopic(ROOT, machine.ident, channel);
  broker.connect('observer');
  broker.subscribe('observer', Machines.lineFilter(ROOT, fleet.siteId, fleet.fleetId), (msg) => {
    heard.push({ channel: msg.topic.slice(topic('').length), body: JSON.parse(msg.payload).body });
  });
  await machine.start();
  let sent = 0;
  const send = (op: string, args: Record<string, unknown>, cmdId = `c-${sent++}`) => {
    broker.publish(topic(CHANNEL.CMD), JSON.stringify(Machines.buildEnvelope(machine.ident, { cmdId, op, args })));
    return cmdId;
  };
  const settle = async () => { await new Promise((r) => setTimeout(r, 10)); await machine.idle(); };
  const replies = () => heard.filter((h) => h.channel === CHANNEL.REPLY).map((h) => h.body);
  const retained = (channel: string): Record<string, any> | undefined => {
    const [msg] = broker.retained(topic(channel));
    return msg ? JSON.parse(msg.payload).body : undefined;
  };
  return { machine, heard, send, settle, replies, retained };
}

let rig: Awaited<ReturnType<typeof makeRig>>;

beforeEach(async () => {
  rig = await makeRig();
});

afterEach(async () => {
  await rig.settle();
  await rig.machine.stop();
  vi.restoreAllMocks();
});

describe('MockMachine', () => {
  it('takes its identity from its fleet', () => {
    expect(rig.machine.ident).toMatchObject({ siteId: 'site-1', machineId: 'bench-01' });
    expect(rig.machine.machineId).toBe('bench-01');
  });

  it('announces itself with retained presence and an idle snapshot that lists no alarms', () => {
    expect(rig.retained(CHANNEL.PRESENCE)).toMatchObject({ online: true });
    expect(rig.retained(CHANNEL.SNAPSHOT)).toMatchObject({ mode: MODE.IDLE, jobs: [], alarms: [], cycles: 0 });
  });

  it('answers an op of its own, and a repeated command id with its first answer', async () => {
    const cmdId = rig.send(PING, {});
    await rig.settle();
    rig.send(PING, {}, cmdId);
    await rig.settle();
    const answers = rig.replies().filter((body) => body.cmdId === cmdId);
    expect(answers.map((body) => body.reason)).toEqual(['pong', 'pong (repeat)']);
  });

  it('refuses an op it does not know', async () => {
    const cmdId = rig.send('polish', {});
    await rig.settle();
    expect(rig.replies()).toContainEqual({ cmdId, status: REPLY_STATUS.REFUSED, reason: 'unknown op polish' });
  });

  it('refuses a command past its expiry', async () => {
    const cmdId = rig.send(PING, { expiresAt: '2020-01-01T00:00:00.000Z' });
    await rig.settle();
    expect(rig.replies().find((body) => body.cmdId === cmdId)).toMatchObject({ status: REPLY_STATUS.REFUSED, reason: 'expired at 2020-01-01T00:00:00.000Z' });
  });

  it('hands a dispatch to the machine kind, and publishes a snapshot when asked', async () => {
    const dispatched = rig.send(OP.DISPATCH, {});
    const asked = rig.send(OP.SNAPSHOT, {});
    await rig.settle();
    expect(rig.replies().find((body) => body.cmdId === dispatched)).toMatchObject({ status: REPLY_STATUS.REFUSED, reason: 'takes no jobs' });
    expect(rig.replies().find((body) => body.cmdId === asked)).toMatchObject({ status: REPLY_STATUS.ACCEPTED, reason: 'snapshot published' });
  });

  it('refuses a cancel for a job it does not hold', async () => {
    const cmdId = rig.send(OP.CANCEL, { jobId: 'A-9999' });
    await rig.settle();
    expect(rig.replies().find((body) => body.cmdId === cmdId)).toMatchObject({ status: REPLY_STATUS.REFUSED, reason: 'no open job A-9999' });
  });

  it('says it is offline when it stops, and keeps silent while its link is down', async () => {
    await rig.machine.stop();
    expect(rig.retained(CHANNEL.PRESENCE)).toMatchObject({ online: false, reason: 'graceful' });
    const spoken = () => rig.heard.filter((h) => h.channel !== CHANNEL.CMD).length;
    const before = spoken();
    rig.send(OP.SNAPSHOT, {});
    await rig.settle();
    expect(spoken()).toBe(before);
  });
});
