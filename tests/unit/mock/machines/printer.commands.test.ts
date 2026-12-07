import { Machines } from '@hotmeshio/long-tail';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LIGHT_MODE, PRINT_PAUSED, PRINT_SPEED, PRINT_STOPPED, PRINTER_OP } from '../../../../src/modules/constants';
import { spyOnLog } from '../../../helpers/log-spy';
import { dispatchArgs, makePrinterHarness, stubArtifact, type PrinterHarness } from '../../../helpers/printer-harness';

const { CHANNEL, JOB_EVENT, LEVEL, OP, REPLY_STATUS } = Machines;
const JOB = 'A-1042-print';
const CYCLE_MS = 40;

let rig: PrinterHarness;

const tick = (ms = CYCLE_MS / 2) => new Promise<void>((done) => setTimeout(done, ms));
const events = () => rig.jobEvents().map((body) => body.event);
const answerTo = (cmdId: string) => rig.replies().find((body) => body.cmdId === cmdId);
const alarms = (code: string) => rig.bodies(`${CHANNEL.ALARM}/${code}`);

/** Start a print and wait until the printer reports it running. */
async function printing(): Promise<void> {
  rig.send(OP.DISPATCH, dispatchArgs());
  await tick(CYCLE_MS / 8);
  expect(events()).toContain(JOB_EVENT.STARTED);
}

beforeEach(async () => {
  spyOnLog();
  stubArtifact();
  rig = makePrinterHarness({ cycleMs: CYCLE_MS });
  await rig.printer.start();
});

afterEach(async () => {
  await rig.settle();
  await rig.printer.stop();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('MockPrinter commands', () => {
  it('refuses pause, resume and stop when no print is running', async () => {
    const ids = [rig.send(OP.PAUSE), rig.send(OP.RESUME), rig.send(OP.STOP)];
    await rig.settle();
    expect(ids.map((id) => answerTo(id))).toEqual([
      { cmdId: ids[0], status: REPLY_STATUS.REFUSED, reason: 'no print running' },
      { cmdId: ids[1], status: REPLY_STATUS.REFUSED, reason: 'no paused print' },
      { cmdId: ids[2], status: REPLY_STATUS.REFUSED, reason: 'no print running' },
    ]);
  });

  it('holds a paused print under a warning, and finishes it once resumed', async () => {
    await printing();
    const paused = rig.send(OP.PAUSE);
    await tick(CYCLE_MS * 2);
    expect(answerTo(paused)).toMatchObject({ status: REPLY_STATUS.ACCEPTED, reason: `paused ${JOB}` });
    expect(alarms(PRINT_PAUSED).at(-1)).toMatchObject({ code: PRINT_PAUSED, level: LEVEL.WARNING, active: true });
    expect(events()).not.toContain(JOB_EVENT.ARRIVED);

    const resumed = rig.send(OP.RESUME);
    await rig.settle();
    expect(answerTo(resumed)).toMatchObject({ status: REPLY_STATUS.ACCEPTED, reason: `resumed ${JOB}` });
    expect(alarms(PRINT_PAUSED).at(-1)).toMatchObject({ active: false });
    expect(events()).toContain(JOB_EVENT.ARRIVED);
  });

  it('answers a second pause as already paused, and refuses a resume of a print that runs', async () => {
    await printing();
    const refused = rig.send(OP.RESUME);
    rig.send(OP.PAUSE);
    const again = rig.send(OP.PAUSE);
    await tick();
    expect(answerTo(refused)).toMatchObject({ status: REPLY_STATUS.REFUSED, reason: 'no paused print' });
    expect(answerTo(again)).toMatchObject({ status: REPLY_STATUS.ACCEPTED, reason: `${JOB} already paused` });
    expect(alarms(PRINT_PAUSED).filter((body) => body.active)).toHaveLength(1);
    rig.send(OP.RESUME);
  });

  it('gives a stopped print up under a warning that clears a cycle later', async () => {
    await printing();
    const stopped = rig.send(OP.STOP);
    await rig.settle();
    expect(answerTo(stopped)).toMatchObject({ status: REPLY_STATUS.ACCEPTED, reason: `stopped ${JOB}` });
    expect(events()).not.toContain(JOB_EVENT.ARRIVED);
    expect(rig.jobEvents().filter((body) => body.event === JOB_EVENT.WITHDRAWN)).toEqual([
      expect.objectContaining({ unitId: 'A-1042-1', reason: PRINT_STOPPED }),
      expect.objectContaining({ unitId: 'A-1042-2', reason: PRINT_STOPPED }),
    ]);
    expect(alarms(PRINT_STOPPED).map((body) => [body.level, body.active])).toEqual([[LEVEL.WARNING, true], [LEVEL.WARNING, false]]);
    expect(rig.retained(CHANNEL.SNAPSHOT)).toMatchObject({ jobs: [], alarms: [] });
  });

  it('stops a paused print: the pause clears and the job is given up', async () => {
    await printing();
    rig.send(OP.PAUSE);
    await tick();
    rig.send(OP.STOP);
    await rig.settle();
    expect(alarms(PRINT_PAUSED).at(-1)).toMatchObject({ active: false });
    expect(events()).toContain(JOB_EVENT.WITHDRAWN);
    expect(events()).not.toContain(JOB_EVENT.ARRIVED);
  });

  it('prints the next job after a stop', async () => {
    await printing();
    rig.send(OP.STOP);
    await rig.settle();
    rig.send(OP.DISPATCH, dispatchArgs({ jobId: 'A-1043-print', orderRef: 'A-1043', units: [{ unitId: 'A-1043-1', carrierId: null }] }));
    await rig.settle();
    expect(rig.jobEvents().filter((body) => body.event === JOB_EVENT.ARRIVED).map((body) => body.jobId)).toEqual(['A-1043-print']);
  });

  it('sets the print speed and answers with the level it runs at', async () => {
    const set = rig.send(PRINTER_OP.PRINT_SPEED, { level: PRINT_SPEED.SPORT });
    const bad = rig.send(PRINTER_OP.PRINT_SPEED, { level: 'warp' });
    await rig.settle();
    expect(answerTo(set)).toEqual({ cmdId: set, status: REPLY_STATUS.ACCEPTED, reason: 'speed sport', data: { level: PRINT_SPEED.SPORT } });
    expect(answerTo(bad)).toEqual({ cmdId: bad, status: REPLY_STATUS.REFUSED, reason: 'unknown speed warp' });
  });

  it('turns the chamber light on and off, and refuses a value that is neither', async () => {
    const off = rig.send(PRINTER_OP.CHAMBER_LIGHT, { mode: LIGHT_MODE.OFF });
    const on = rig.send(PRINTER_OP.CHAMBER_LIGHT, { mode: LIGHT_MODE.ON });
    const bad = rig.send(PRINTER_OP.CHAMBER_LIGHT, { mode: 'dim' });
    await rig.settle();
    expect(answerTo(off)).toMatchObject({ status: REPLY_STATUS.ACCEPTED, reason: 'chamber light off', data: { mode: LIGHT_MODE.OFF } });
    expect(answerTo(on)).toMatchObject({ status: REPLY_STATUS.ACCEPTED, reason: 'chamber light on', data: { mode: LIGHT_MODE.ON } });
    expect(answerTo(bad)).toMatchObject({ status: REPLY_STATUS.REFUSED, reason: 'unknown light mode dim' });
  });
});
