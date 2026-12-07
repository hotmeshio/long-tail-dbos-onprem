import { Machines } from '@hotmeshio/long-tail';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LOG_EVENTS } from '../../../../src/modules/constants';
import { spyOnLog } from '../../../helpers/log-spy';
import { dispatchArgs, makePrinterHarness, stubArtifact, type PrinterHarness } from '../../../helpers/printer-harness';

const { CHANNEL, JOB_EVENT, LEVEL, OP } = Machines;
const CODE = 'filament-out';
const ALARM_CHANNEL = `${CHANNEL.ALARM}/${CODE}`;

let rig: PrinterHarness;
let logged: ReturnType<typeof spyOnLog>;

beforeEach(async () => {
  logged = spyOnLog();
  stubArtifact();
  rig = makePrinterHarness({ alarm: { code: CODE, percent: 40 } });
  await rig.printer.start();
});

afterEach(async () => {
  await rig.settle();
  await rig.printer.stop();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const events = () => rig.jobEvents().map((body) => body.event);

describe('MockPrinter alarm', () => {
  it('raises the alarm at the first progress step past its percent and gives the job up', async () => {
    rig.send(OP.DISPATCH, dispatchArgs());
    await rig.settle();
    expect(events()).not.toContain(JOB_EVENT.ARRIVED);
    expect(rig.jobEvents().filter((body) => body.event === JOB_EVENT.PROGRESS).map((body) => body.percent)).toEqual([25, 25, 50, 50]);
    expect(rig.jobEvents().filter((body) => body.event === JOB_EVENT.WITHDRAWN)).toEqual([
      expect.objectContaining({ unitId: 'A-1042-1', reason: CODE }),
      expect.objectContaining({ unitId: 'A-1042-2', reason: CODE }),
    ]);
    expect(logged.contexts(LOG_EVENTS.PRINTER_JOB_FAILED)).toEqual([{ jobId: 'A-1042-print', reason: CODE }]);
  });

  it('publishes the alarm active, then cleared, under its id', async () => {
    rig.send(OP.DISPATCH, dispatchArgs());
    await rig.settle();
    const [raised, cleared] = rig.bodies(ALARM_CHANNEL);
    expect(raised).toMatchObject({ alarmId: CODE, code: CODE, level: LEVEL.CRITICAL, active: true, clearedAt: null });
    expect(cleared).toMatchObject({ alarmId: CODE, active: false, raisedAt: raised.raisedAt });
    expect(cleared.clearedAt).toEqual(expect.any(String));
    expect(rig.retained(ALARM_CHANNEL)).toMatchObject({ active: false });
  });

  it('lists the alarm in its snapshot while it is active', async () => {
    rig.send(OP.DISPATCH, dispatchArgs());
    await rig.settle();
    const listed = rig.bodies(CHANNEL.SNAPSHOT).map((body) => body.alarms);
    expect(listed).toContainEqual([CODE]);
    expect(listed.at(-1)).toEqual([]);
    expect(rig.retained(CHANNEL.SNAPSHOT)).toMatchObject({ jobs: [], alarms: [] });
  });

  it('prints its next job through', async () => {
    rig.send(OP.DISPATCH, dispatchArgs());
    await rig.settle();
    rig.send(OP.DISPATCH, dispatchArgs({ jobId: 'A-1042-print-2' }));
    await rig.settle();
    expect(rig.jobEvents().filter((body) => body.event === JOB_EVENT.ARRIVED).map((body) => body.jobId)).toEqual(['A-1042-print-2', 'A-1042-print-2']);
    expect(rig.bodies(ALARM_CHANNEL)).toHaveLength(2);
  });

  it('prints through when the alarm percent is never reached', async () => {
    rig = makePrinterHarness({ alarm: { code: CODE, percent: 101 } });
    await rig.printer.start();
    rig.send(OP.DISPATCH, dispatchArgs());
    await rig.settle();
    expect(events()).toContain(JOB_EVENT.ARRIVED);
    expect(rig.bodies(ALARM_CHANNEL)).toEqual([]);
  });
});
