import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { planOrder, planSalesOrder } from '../../../../src/activities/order/plan';
import { ASSET, PROCESS } from '../../../../src/modules/constants';
import { PROFILE, STAGED_FRAME_NAME, sha256Of, stagedItem } from '../../../helpers/order-fixtures';

const SET = ['SITE_ID', 'ASSET_BASE_URL', 'ASSET_PORT', 'REPORT_RETRY_BASE_SECONDS', 'REPORT_RETRY_CAP_SECONDS'];
const earlier = Object.fromEntries(SET.map((name) => [name, process.env[name]]));
const prescription = { as: ASSET.PRESCRIPTION, name: 'A-1042-prescription.json', sha256: sha256Of('{}'), size: 2 };
const plan = (item = stagedItem(), escalationId = 'esc-1') => planOrder({ escalationId, item, profile: PROFILE });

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
  it('plans the print for the site, with the sales order profile', async () => {
    const planned = await plan();
    expect(planned.site).toBe('site-1');
    expect(planned.print).toMatchObject(PROFILE);
  });

  it('points the printer at the staged frame on the asset server, with its checksum', async () => {
    process.env.ASSET_BASE_URL = 'http://site.invalid:3001/';
    const item = stagedItem();
    const { print } = await plan(item, 'esc-4');
    expect(print.gcodeUrl).toBe(`http://site.invalid:3001/esc-4/${STAGED_FRAME_NAME}`);
    expect(print.sha256).toBe(item.assets[0].sha256);
  });

  it('picks the frame among several assets', async () => {
    const frame = stagedItem().assets[0];
    const { print } = await plan(stagedItem({ assets: [prescription, frame] }));
    expect(print.gcodeUrl).toBe(`http://localhost:3001/esc-1/${STAGED_FRAME_NAME}`);
    expect(print.sha256).toBe(frame.sha256);
  });

  it('throws for an item with no frame to print', async () => {
    await expect(plan(stagedItem({ assets: [prescription] }))).rejects.toThrow(`order A-1042 has no "${ASSET.FRAME}" file to print`);
  });

  it('carries the site from the environment', async () => {
    process.env.SITE_ID = 'site-9';
    expect((await plan()).site).toBe('site-9');
  });
});

describe('planOrder station jobs', () => {
  it("plans a job for each station, naming its files on the site's share", async () => {
    const frame = stagedItem().assets[0];
    const { stations } = await plan(stagedItem({ assets: [frame, prescription] }));
    expect(Object.keys(stations)).toEqual([PROCESS.MOUNTING, PROCESS.EDGING, PROCESS.INSPECTING]);
    expect(stations[PROCESS.EDGING].artifacts.map((file) => file.file_path)).toEqual([`\\\\site-1\\manufacturing\\esc-1\\${STAGED_FRAME_NAME}`]);
    expect(stations[PROCESS.INSPECTING].artifacts.map((file) => file.file_path)).toEqual(['\\\\site-1\\manufacturing\\esc-1\\A-1042-prescription.json']);
  });
});

describe('planSalesOrder', () => {
  it('names the site and defaults the report backoff', async () => {
    expect(await planSalesOrder()).toEqual({ site: 'site-1', report: { baseSeconds: 5, capSeconds: 300 } });
  });

  it('carries the site and the report backoff from the environment', async () => {
    Object.assign(process.env, { SITE_ID: 'site-9', REPORT_RETRY_BASE_SECONDS: '2', REPORT_RETRY_CAP_SECONDS: '16' });
    expect(await planSalesOrder()).toEqual({ site: 'site-9', report: { baseSeconds: 2, capSeconds: 16 } });
  });
});
