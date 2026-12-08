import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { planOrder } from '../../../../src/activities/order/plan';
import { ASSET, BIN_DEFAULT, PROCESS, WAIT_TIMEOUT } from '../../../../src/modules/constants';
import { FRAME_NAME, makeGlassesInput, sha256Of } from '../../../helpers/order-fixtures';

const SET = [
  'SITE_ID', 'PRINT_MODEL', 'PRINT_FILAMENT', 'ASSET_BASE_URL', 'ASSET_PORT',
  'BIN_KEY', 'BIN_DESTINATION', 'BIN_MAX', 'BIN_TIMEOUT', 'REPORT_RETRY_BASE_SECONDS', 'REPORT_RETRY_CAP_SECONDS',
];
const earlier = Object.fromEntries(SET.map((name) => [name, process.env[name]]));
const prescription = { as: ASSET.PRESCRIPTION, name: 'prescription.json', sha256: sha256Of('{}'), size: 2 };

beforeEach(() => {
  for (const name of SET) delete process.env[name];
});

afterEach(() => {
  for (const name of SET) {
    if (earlier[name] === undefined) delete process.env[name];
    else process.env[name] = earlier[name];
  }
});

describe('planOrder print', () => {
  it('plans the print for the site, on the printer model and filament it stocks', async () => {
    const plan = await planOrder(makeGlassesInput());
    expect(plan.site).toBe('site-1');
    expect(plan.print).toMatchObject({ printerModel: 'P1S', filament: 'PLA' });
  });

  it('points the printer at the staged frame on the asset server, with its checksum', async () => {
    process.env.ASSET_BASE_URL = 'http://site.invalid:3001/';
    const input = makeGlassesInput({ escalationId: 'esc-4' });
    const { print } = await planOrder(input);
    expect(print.gcodeUrl).toBe(`http://site.invalid:3001/esc-4/${FRAME_NAME}`);
    expect(print.sha256).toBe(input.assets[0].sha256);
  });

  it('picks the frame among several assets', async () => {
    const frame = makeGlassesInput().assets[0];
    const { print } = await planOrder(makeGlassesInput({ assets: [prescription, frame] }));
    expect(print.gcodeUrl).toBe(`http://localhost:3001/esc-1/${FRAME_NAME}`);
    expect(print.sha256).toBe(frame.sha256);
  });

  it('throws for an order with no frame to print', async () => {
    await expect(planOrder(makeGlassesInput({ assets: [prescription] }))).rejects.toThrow(`order A-1042 has no "${ASSET.FRAME}" file to print`);
  });

  it('carries the site, the model and the filament from the environment', async () => {
    Object.assign(process.env, { SITE_ID: 'site-9', PRINT_MODEL: 'X1C', PRINT_FILAMENT: 'PETG' });
    const plan = await planOrder(makeGlassesInput());
    expect(plan.site).toBe('site-9');
    expect(plan.print).toMatchObject({ printerModel: 'X1C', filament: 'PETG' });
  });
});

describe('planOrder station jobs', () => {
  it('plans a job for each station, naming its files on the site\'s share', async () => {
    const frame = makeGlassesInput().assets[0];
    const { stations } = await planOrder(makeGlassesInput({ assets: [frame, prescription] }));
    expect(Object.keys(stations)).toEqual([PROCESS.EDGING, PROCESS.MOUNTING, PROCESS.INSPECTING]);
    expect(stations[PROCESS.EDGING].artifacts.map((file) => file.file_path)).toEqual([
      `\\\\site-1\\manufacturing\\esc-1\\${FRAME_NAME}`,
      '\\\\site-1\\manufacturing\\esc-1\\prescription.json',
    ]);
  });
});

describe('planOrder pack and report', () => {
  it('packs into the default bin', async () => {
    expect((await planOrder(makeGlassesInput())).pack).toEqual({
      binKey: BIN_DEFAULT.KEY,
      destination: BIN_DEFAULT.DESTINATION,
      max: BIN_DEFAULT.MAX,
      timeout: BIN_DEFAULT.TIMEOUT,
      packageTimeout: WAIT_TIMEOUT.PACKAGE,
    });
  });

  it('carries the bin and the report backoff from the environment', async () => {
    Object.assign(process.env, {
      BIN_KEY: 'bin-9', BIN_DESTINATION: 'Austin', BIN_MAX: '4', BIN_TIMEOUT: '1h',
      REPORT_RETRY_BASE_SECONDS: '2', REPORT_RETRY_CAP_SECONDS: '16',
    });
    const plan = await planOrder(makeGlassesInput());
    expect(plan.pack).toMatchObject({ binKey: 'bin-9', destination: 'Austin', max: 4, timeout: '1h' });
    expect(plan.report).toEqual({ baseSeconds: 2, capSeconds: 16 });
  });

  it('defaults the report backoff', async () => {
    expect((await planOrder(makeGlassesInput())).report).toEqual({ baseSeconds: 5, capSeconds: 300 });
  });

  it('throws on a bin size that is no number', async () => {
    process.env.BIN_MAX = 'many';
    await expect(planOrder(makeGlassesInput())).rejects.toThrow('BIN_MAX');
  });
});
