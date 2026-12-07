import { Machines } from '@hotmeshio/long-tail';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { spyOnLog } from '../../../helpers/log-spy';
import { dispatchArgs, makePrinterHarness, stubArtifact, type PrinterHarness } from '../../../helpers/printer-harness';

const { CHANNEL, JOB_EVENT, MODE, OP, REPLY_STATUS } = Machines;
const JOB = 'A-1042-print';

let rig: PrinterHarness;

beforeEach(async () => {
  spyOnLog();
  stubArtifact();
  rig = makePrinterHarness();
  await rig.printer.start();
});

afterEach(async () => {
  await rig.settle();
  await rig.printer.stop();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('MockMachine', () => {
  it('takes its identity from its fleet, address included', () => {
    expect(rig.printer.ident).toMatchObject({ siteId: 'site-1', machineId: 'p1s-01', address: 'PRN-001' });
    expect(rig.printer.machineId).toBe('p1s-01');
  });

  it('announces itself with retained presence and an idle snapshot that lists no alarms', () => {
    expect(rig.retained(CHANNEL.PRESENCE)).toMatchObject({ online: true });
    expect(rig.retained(CHANNEL.SNAPSHOT)).toMatchObject({ mode: MODE.IDLE, jobs: [], alarms: [], cycles: 0 });
  });

  it('answers a repeated command id with its first answer and does the work once', async () => {
    const cmdId = rig.send(OP.DISPATCH, dispatchArgs());
    await rig.settle();
    rig.send(OP.DISPATCH, dispatchArgs(), cmdId);
    await rig.settle();
    expect(rig.replies().map((body) => body.reason)).toEqual([`queued ${JOB}`, `queued ${JOB} (repeat)`]);
    expect(rig.jobEvents().filter((body) => body.event === JOB_EVENT.QUEUED)).toHaveLength(2);
  });

  it('refuses an op it does not know', async () => {
    const cmdId = rig.send('polish');
    await rig.settle();
    expect(rig.replies()).toEqual([{ cmdId, status: REPLY_STATUS.REFUSED, reason: 'unknown op polish' }]);
  });

  it('refuses a command past its expiry', async () => {
    rig.send(OP.DISPATCH, dispatchArgs({ expiresAt: '2020-01-01T00:00:00.000Z' }));
    await rig.settle();
    expect(rig.replies()[0]).toMatchObject({ status: REPLY_STATUS.REFUSED, reason: 'expired at 2020-01-01T00:00:00.000Z' });
    expect(rig.jobEvents()).toEqual([]);
  });

  it('publishes a snapshot when asked', async () => {
    const before = rig.bodies(CHANNEL.SNAPSHOT).length;
    rig.send(OP.SNAPSHOT);
    await rig.settle();
    expect(rig.bodies(CHANNEL.SNAPSHOT)).toHaveLength(before + 1);
    expect(rig.replies()[0]).toMatchObject({ status: REPLY_STATUS.ACCEPTED, reason: 'snapshot published' });
  });

  it('withdraws an open job on cancel and refuses a cancel for a job it does not hold', async () => {
    rig = makePrinterHarness({ cycleMs: 40 });
    await rig.printer.start();
    rig.send(OP.DISPATCH, dispatchArgs());
    await new Promise<void>((done) => setTimeout(done, 5));
    rig.send(OP.CANCEL, { jobId: JOB });
    rig.send(OP.CANCEL, { jobId: 'A-9999-print' });
    await rig.settle();
    expect(rig.replies().map((body) => body.reason)).toEqual([`queued ${JOB}`, `withdrew ${JOB}`, 'no open job A-9999-print']);
    expect(rig.jobEvents().some((body) => body.event === JOB_EVENT.WITHDRAWN)).toBe(true);
    expect(rig.jobEvents().some((body) => body.event === JOB_EVENT.ARRIVED)).toBe(false);
  });

  it('says it is offline when it stops', async () => {
    await rig.printer.stop();
    expect(rig.retained(CHANNEL.PRESENCE)).toMatchObject({ online: false, reason: 'graceful' });
  });

  it('keeps silent while its link is down', async () => {
    await rig.printer.stop();
    const before = rig.heard.length;
    rig.send(OP.SNAPSHOT);
    await rig.settle();
    expect(rig.heard).toHaveLength(before);
  });
});
