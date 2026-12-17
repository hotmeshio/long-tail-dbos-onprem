import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CANCELLED, printErrorOf, RUNOUT } from '../../../../mock/machines/printer';
import { AREA, PRINTER_FAULT } from '../../../../src/trials';
import { spyOnLog } from '../../../helpers/log-spy';
import { makePrinterHarness, projectFile, type PrinterHarness } from '../../../helpers/printer-harness';
import { programsOf, striking } from '../../../helpers/trial-program';

const programmed = (kind: string) => ({ programs: programsOf(striking(AREA.PRINTER, kind)) });

let rig: PrinterHarness;

async function open(settings: Parameters<typeof makePrinterHarness>[0] = {}): Promise<void> {
  rig = makePrinterHarness(settings);
  await rig.printer.start();
}

beforeEach(() => { spyOnLog(); });

afterEach(async () => {
  await rig.printer.stop();
  vi.restoreAllMocks();
});

describe('MockPrinter', () => {
  it('takes requests and reports on its own broker\'s topics, as a P1S does, and leaves presence to the connector', async () => {
    await open();
    expect(rig.topic('report')).toBe('device/PRN-001/report');
    rig.ask({ pushing: { sequence_id: 'p0', command: 'pushall' } });
    await rig.settle();
    expect(rig.reports).toHaveLength(1);
    expect(rig.broker.retained('device/PRN-001/#')).toEqual([]);
  });

  it('answers pushall with a full report of its state', async () => {
    await open();
    rig.ask({ pushing: { sequence_id: 'p1', command: 'pushall' } });
    await rig.settle();
    expect(rig.reports[0].print).toMatchObject({ command: 'push_status', msg: 0, gcode_state: 'IDLE', subtask_name: '', print_error: 0, mc_percent: 0 });
  });

  it('acks a print of a file on its card, names the job, prepares, lays its layers and finishes', async () => {
    await open();
    rig.stage();
    rig.ask(projectFile());
    await rig.until('FINISH');
    expect(rig.acks()[0]).toEqual({ sequence_id: 'row-1:dispatch', command: 'project_file', param: 'Metadata/plate_1.gcode', reason: 'success', result: 'success' });
    const statuses = rig.statuses();
    expect(statuses[0]).toMatchObject({ subtask_name: 'twin-p1s-01-13-printing~A-1042', gcode_file: 'A-1042-1.gcode.3mf' });
    expect(statuses.filter((s) => s.stg_cur > 0 && s.stg_cur < 255).map((s) => s.stg_cur)).toEqual([2, 1, 7]);
    expect(statuses.filter((s) => s.stg_cur === 0).map((s) => s.mc_percent)).toEqual([13, 25, 38, 50, 63, 75, 88]);
    expect(statuses.at(-1)).toMatchObject({ gcode_state: 'FINISH', mc_percent: 100 });
  });

  it('skips bed leveling when the request turns it off', async () => {
    await open();
    rig.stage();
    rig.ask(projectFile({ bed_levelling: false }));
    await rig.until('FINISH');
    expect(rig.statuses().filter((s) => s.stg_cur > 0 && s.stg_cur < 255).map((s) => s.stg_cur)).toEqual([2, 7]);
  });

  it('refuses a print whose file is not on its card', async () => {
    await open();
    rig.ask(projectFile());
    await rig.settle();
    expect(rig.acks()[0]).toMatchObject({ sequence_id: 'row-1:dispatch', result: 'fail', reason: 'A-1042-1.gcode.3mf is not on the SD card' });
    expect(rig.statuses()).toEqual([]);
  });

  it('refuses a print while it is busy, with the busy error code', async () => {
    await open({ cycleMs: 400 });
    rig.stage();
    rig.ask(projectFile());
    await rig.settle();
    rig.ask(projectFile({ sequence_id: 'row-2:dispatch' }));
    await rig.settle();
    expect(rig.acks().map((a) => a.err_code ?? a.result)).toEqual(['success', 84033544]);
  });

  it('pauses, resumes and stops the running print as asked', async () => {
    await open({ cycleMs: 400 });
    rig.stage();
    rig.ask(projectFile());
    await rig.settle();
    rig.ask({ print: { sequence_id: 'c1', command: 'pause', param: '' } });
    await rig.settle();
    expect(rig.printer.state.gcode_state).toBe('PAUSE');
    rig.ask({ print: { sequence_id: 'c2', command: 'resume', param: '' } });
    await rig.settle();
    expect(rig.printer.state.gcode_state).toBe('RUNNING');
    rig.ask({ print: { sequence_id: 'c3', command: 'stop', param: '' } });
    await rig.settle();
    // As a P1S stops: the cancel code alone, then FAILED with the error cleared
    expect(rig.statuses().slice(-2)).toMatchObject([{ print_error: CANCELLED }, { gcode_state: 'FAILED', print_error: 0 }]);
    expect(rig.statuses().at(-2)).not.toHaveProperty('gcode_state');
    expect(rig.acks().map((a) => a.sequence_id)).toEqual(['row-1:dispatch', 'c1', 'c2', 'c3']);
  });

  it('acks a print speed and the chamber light, the light as a system message', async () => {
    await open();
    rig.ask({ print: { sequence_id: 's1', command: 'print_speed', param: '3' } });
    const light = { sequence_id: 'l1', command: 'ledctrl', led_node: 'chamber_light', led_mode: 'off', led_on_time: 500, led_off_time: 500, loop_times: 0, interval_time: 0 };
    rig.ask({ system: light });
    rig.ask({ pushing: { sequence_id: 'p1', command: 'pushall' } });
    await rig.settle();
    expect(rig.printer.state.spd_lvl).toBe(3);
    // The ack echoes the request, as a P1S's does; the full report shows the light as set
    expect(rig.reports.find((r) => r.system)?.system).toEqual({ ...light, reason: 'success', result: 'success' });
    expect(rig.reports.at(-1)?.print.lights_report).toEqual([{ node: 'chamber_light', mode: 'off' }]);
  });
});

describe('MockPrinter faults a trial programs', () => {
  it('pauses with an error partway through the print, and finishes once resumed', async () => {
    await open(programmed(PRINTER_FAULT.PAUSED));
    rig.stage();
    rig.ask(projectFile());
    await rig.until('PAUSE');
    expect(rig.printer.state).toMatchObject({ gcode_state: 'PAUSE', print_error: 0x03008008 });
    rig.ask({ print: { sequence_id: 'c1', command: 'resume', param: '' } });
    await rig.until('FINISH');
    expect(rig.printer.state.print_error).toBe(0);
  });

  it('runs out of filament half way, and finishes once resumed', async () => {
    await open(programmed(PRINTER_FAULT.FILAMENT_OUT));
    rig.stage();
    rig.ask(projectFile());
    await rig.until('PAUSE');
    expect(rig.printer.state).toMatchObject({ print_error: RUNOUT, mc_percent: 38 });
    rig.ask({ print: { sequence_id: 'c1', command: 'resume', param: '' } });
    await rig.until('FINISH');
    expect(rig.statuses().filter((s) => s.print_error === RUNOUT)).toHaveLength(1);
  });

  it('fails the print partway', async () => {
    await open(programmed(PRINTER_FAULT.FAILED));
    rig.stage();
    rig.ask(projectFile());
    await rig.until('FAILED');
    expect(rig.printer.state).toMatchObject({ gcode_state: 'FAILED', print_error: 0, stg_cur: 255 });
    expect(rig.statuses().filter((s) => s.stg_cur === 0).map((s) => s.mc_percent)).toEqual([13, 25, 38, 50]);
  });

  it('prints clean on the unit\'s second print, and for a unit no trial names', async () => {
    await open(programmed(PRINTER_FAULT.FAILED));
    rig.stage();
    rig.ask(projectFile());
    await rig.until('FAILED');
    rig.ask(projectFile());
    await rig.until('FINISH');
    expect(rig.statuses().filter((s) => s.gcode_state === 'FAILED')).toHaveLength(1);
  });

  it('reads an error from its written code, and refuses anything else', () => {
    expect(printErrorOf('07FF-8011')).toBe(134184977);
    expect(printErrorOf('0300-8008')).toBe(0x03008008);
    expect(() => printErrorOf('nozzle-clog')).toThrow('a printer error reads like 0300-8008, got "nozzle-clog"');
  });
});
