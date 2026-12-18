import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';

const ftps = vi.hoisted(() => ({ uploadFile: vi.fn(), deleteFile: vi.fn() }));
vi.mock('../../../../src/lib/printer-ftps', () => ftps);

import { clearFromPrinter, stageOnPrinter } from '../../../../src/activities/machines/printer-files';
import { sha256Of } from '../../../helpers/order-fixtures';
import { spyOnLog } from '../../../helpers/log-spy';

const work = mkdtempSync(join(tmpdir(), 'work-'));
const BYTES = 'frame';
const URL = 'http://app:3001/esc-1/round-48.gcode.3mf';

beforeEach(() => {
  vi.restoreAllMocks();
  spyOnLog();
  ftps.uploadFile.mockReset();
  ftps.deleteFile.mockReset();
  process.env.WORK_DIR = work;
  process.env.BAMBU_HOSTS = '*:machines';
  process.env.BAMBU_ACCESS_CODES = '*:code';
  process.env.BAMBU_FTPS_PORTS = 'p1s-01:9901';
  delete process.env.BAMBU_FTPS;
  mkdirSync(join(work, 'esc-1'), { recursive: true });
  writeFileSync(join(work, 'esc-1', 'round-48.gcode.3mf'), BYTES);
});

describe('stageOnPrinter', () => {
  it('uploads the order file to the printer it names and returns the card URL', async () => {
    ftps.uploadFile.mockResolvedValue('file:///sdcard/cache/A-1042-1.gcode.3mf');
    expect(await stageOnPrinter('p1s-01', URL, sha256Of(BYTES), 'A-1042-1.gcode.3mf')).toEqual({ ok: true, url: 'file:///sdcard/cache/A-1042-1.gcode.3mf', name: 'A-1042-1.gcode.3mf' });
    expect(ftps.uploadFile).toHaveBeenCalledWith({ host: 'machines', port: 9901, code: 'code' }, join(work, 'esc-1', 'round-48.gcode.3mf'), 'A-1042-1.gcode.3mf');
  });

  it('uploads nothing when the file no longer matches the order', async () => {
    expect(await stageOnPrinter('p1s-01', URL, sha256Of('other'), 'A-1042-1.gcode.3mf')).toEqual({ ok: false, reason: 'checksum-mismatch' });
    expect(ftps.uploadFile).not.toHaveBeenCalled();
  });

  it('tries three times, then gives the last reason', async () => {
    const waits: number[] = [];
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms: number) => { waits.push(ms); fn(); return 0; }) as never);
    ftps.uploadFile.mockRejectedValue(new Error('printer FTPS at machines:9901 timed out'));
    expect(await stageOnPrinter('p1s-01', URL, sha256Of(BYTES), 'A-1042-1.gcode.3mf')).toEqual({ ok: false, reason: 'printer FTPS at machines:9901 timed out' });
    expect(waits).toEqual([2_000, 4_000]);
    expect(ftps.uploadFile).toHaveBeenCalledTimes(3);
  });

  it('copies nothing with BAMBU_FTPS off, and names the file in the printer\'s cache', async () => {
    process.env.BAMBU_FTPS = 'off';
    expect(await stageOnPrinter('p1s-01', URL, sha256Of(BYTES), 'A-1042-1.gcode.3mf')).toEqual({ ok: true, url: 'file:///sdcard/cache/A-1042-1.gcode.3mf', name: 'A-1042-1.gcode.3mf' });
    expect(await clearFromPrinter('p1s-01', 'A-1042-1.gcode.3mf')).toBe(true);
    expect(ftps.uploadFile).not.toHaveBeenCalled();
    expect(ftps.deleteFile).not.toHaveBeenCalled();
  });
});

describe('clearFromPrinter', () => {
  it('deletes the file, and says false when the printer cannot be reached', async () => {
    ftps.deleteFile.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('refused'));
    expect(await clearFromPrinter('p1s-01', 'A-1042-1.gcode.3mf')).toBe(true);
    expect(await clearFromPrinter('p1s-01', 'A-1042-1.gcode.3mf')).toBe(false);
  });
});
