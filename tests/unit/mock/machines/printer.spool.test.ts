import { Machines } from '@hotmeshio/long-tail';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FILAMENT_OUT } from '../../../../mock/machines/printer';
import { spyOnLog } from '../../../helpers/log-spy';
import { dispatchArgs, makePrinterHarness, stubArtifact, type PrinterHarness } from '../../../helpers/printer-harness';

const { CHANNEL, JOB_EVENT, LEVEL, OP } = Machines;
const ALARM_CHANNEL = `${CHANNEL.ALARM}/${FILAMENT_OUT}`;

let rig: PrinterHarness;

async function start(settings: Parameters<typeof makePrinterHarness>[0]): Promise<void> {
  rig = makePrinterHarness(settings);
  await rig.printer.start();
}

async function print(n: number): Promise<void> {
  rig.send(OP.DISPATCH, dispatchArgs({ jobId: `job-${n}` }));
  await rig.settle();
}

const jobsThat = (event: string) => [...new Set(rig.jobEvents().filter((body) => body.event === event).map((body) => body.jobId))];

beforeEach(() => {
  spyOnLog();
  stubArtifact();
});

afterEach(async () => {
  await rig.settle();
  await rig.printer.stop();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('MockPrinter spool', () => {
  it('prints as many jobs as the spool lasts, then runs out partway through the next', async () => {
    await start({ spoolPrints: 2 });
    for (const n of [1, 2, 3]) await print(n);
    expect(jobsThat(JOB_EVENT.ARRIVED)).toEqual(['job-1', 'job-2']);
    expect(rig.jobEvents().filter((body) => body.event === JOB_EVENT.WITHDRAWN)).toEqual([
      expect.objectContaining({ jobId: 'job-3', reason: FILAMENT_OUT }),
      expect.objectContaining({ jobId: 'job-3', reason: FILAMENT_OUT }),
    ]);
  });

  it('raises filament-out as a critical alarm, then clears it once the spool is reloaded', async () => {
    await start({ spoolPrints: 1 });
    for (const n of [1, 2]) await print(n);
    const [raised, cleared] = rig.bodies(ALARM_CHANNEL);
    expect(raised).toMatchObject({ alarmId: FILAMENT_OUT, code: FILAMENT_OUT, level: LEVEL.CRITICAL, active: true });
    expect(cleared).toMatchObject({ alarmId: FILAMENT_OUT, active: false });
    expect(rig.retained(CHANNEL.SNAPSHOT)).toMatchObject({ jobs: [], alarms: [] });
  });

  it('prints a full spool again after the reload', async () => {
    await start({ spoolPrints: 1 });
    for (const n of [1, 2, 3, 4]) await print(n);
    expect(jobsThat(JOB_EVENT.ARRIVED)).toEqual(['job-1', 'job-3']);
    expect(jobsThat(JOB_EVENT.WITHDRAWN)).toEqual(['job-2', 'job-4']);
  });

  it('starts partway into its first spool', async () => {
    await start({ spoolPrints: 3, spoolLeft: 1 });
    for (const n of [1, 2]) await print(n);
    expect(jobsThat(JOB_EVENT.ARRIVED)).toEqual(['job-1']);
    expect(jobsThat(JOB_EVENT.WITHDRAWN)).toEqual(['job-2']);
  });

  it('never runs out with no spool set', async () => {
    await start({});
    for (const n of [1, 2, 3]) await print(n);
    expect(jobsThat(JOB_EVENT.ARRIVED)).toEqual(['job-1', 'job-2', 'job-3']);
    expect(rig.bodies(ALARM_CHANNEL)).toEqual([]);
  });
});
