import { Machines } from '@hotmeshio/long-tail';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GANTRY_OP } from '../../../../src/modules/constants';
import { makeGantryHarness } from '../../../helpers/gantry-harness';

const { CHANNEL, MODE, OP, REPLY_STATUS } = Machines;

let rig: Awaited<ReturnType<typeof makeGantryHarness>>;

beforeEach(async () => {
  rig = await makeGantryHarness();
});

afterEach(async () => {
  await rig.settle();
  await rig.gantry.stop();
  vi.restoreAllMocks();
});

describe('MockMachine', () => {
  it('takes its identity from its fleet', () => {
    expect(rig.gantry.ident).toMatchObject({ siteId: 'site-1', machineId: 'gantry-01' });
    expect(rig.gantry.machineId).toBe('gantry-01');
  });

  it('announces itself with retained presence and an idle snapshot that lists no alarms', () => {
    expect(rig.retained(CHANNEL.PRESENCE)).toMatchObject({ online: true });
    expect(rig.retained(CHANNEL.SNAPSHOT)).toMatchObject({ mode: MODE.IDLE, jobs: [], alarms: [], cycles: 0 });
  });

  it('answers a repeated command id with its first answer', async () => {
    const cmdId = rig.send(GANTRY_OP.COMM_CHECK, {});
    await rig.settle();
    rig.send(GANTRY_OP.COMM_CHECK, {}, cmdId);
    await rig.settle();
    const answers = rig.replies().filter((body) => body.cmdId === cmdId);
    expect(answers).toHaveLength(2);
    expect(answers[1].reason).toBe(`${answers[0].reason} (repeat)`);
  });

  it('refuses an op it does not know', async () => {
    const cmdId = rig.send('polish', {});
    await rig.settle();
    expect(rig.replies()).toContainEqual({ cmdId, status: REPLY_STATUS.REFUSED, reason: 'unknown op polish' });
  });

  it('refuses a command past its expiry', async () => {
    const cmdId = rig.send(GANTRY_OP.COMM_CHECK, { expiresAt: '2020-01-01T00:00:00.000Z' });
    await rig.settle();
    expect(rig.replies().find((body) => body.cmdId === cmdId)).toMatchObject({ status: REPLY_STATUS.REFUSED, reason: 'expired at 2020-01-01T00:00:00.000Z' });
  });

  it('publishes a snapshot when asked', async () => {
    const cmdId = rig.send(OP.SNAPSHOT, {});
    await rig.settle();
    expect(rig.replies().find((body) => body.cmdId === cmdId)).toMatchObject({ status: REPLY_STATUS.ACCEPTED, reason: 'snapshot published' });
  });

  it('refuses a cancel for a job it does not hold', async () => {
    const cmdId = rig.send(OP.CANCEL, { jobId: 'A-9999' });
    await rig.settle();
    expect(rig.replies().find((body) => body.cmdId === cmdId)).toMatchObject({ status: REPLY_STATUS.REFUSED, reason: 'no open job A-9999' });
  });

  it('says it is offline when it stops, and keeps silent while its link is down', async () => {
    await rig.gantry.stop();
    expect(rig.retained(CHANNEL.PRESENCE)).toMatchObject({ online: false, reason: 'graceful' });
    const spoken = () => rig.heard.filter((h) => h.channel !== CHANNEL.CMD).length;
    const before = spoken();
    rig.send(OP.SNAPSHOT, {});
    await rig.settle();
    expect(spoken()).toBe(before);
  });
});
