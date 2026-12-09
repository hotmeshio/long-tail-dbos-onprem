import { describe, expect, it } from 'vitest';

import { sharePath, stationJobs } from '../../../../src/activities/order/station-job';
import { ASSET, PROCESS } from '../../../../src/modules/constants';
import { STAGED_FRAME_NAME, sha256Of, stagedItem } from '../../../helpers/order-fixtures';

const SHARE = { host: 'site-1', name: 'manufacturing' };
const prescription = { as: ASSET.PRESCRIPTION, name: 'A-1042-prescription.json', sha256: sha256Of('{}'), size: 2 };
const input = stagedItem({ assets: [stagedItem().assets[0], prescription] });
const jobs = stationJobs('esc-1', input, SHARE);

describe('sharePath', () => {
  it('names a file on the share as a UNC path', () => {
    expect(sharePath(SHARE, 'esc-1', 'a.json')).toBe('\\\\site-1\\manufacturing\\esc-1\\a.json');
  });
});

describe('stationJobs', () => {
  it('names the order as the product and the sales order run as its work order at every station', () => {
    for (const job of Object.values(jobs)) expect(job).toMatchObject({ productId: 'A-1042', workOrderId: 'esc-1' });
  });

  it('gives the edger the frame and the prescription, the others the prescription', () => {
    expect(jobs[PROCESS.EDGING].artifacts.map((file) => file.artifact_id)).toEqual(['A-1042-frame', 'A-1042-prescription']);
    expect(jobs[PROCESS.MOUNTING].artifacts.map((file) => file.artifact_id)).toEqual(['A-1042-prescription']);
    expect(jobs[PROCESS.INSPECTING].artifacts.map((file) => file.artifact_id)).toEqual(['A-1042-prescription']);
  });

  it('describes each file as the spec names it: path, hash, type, size and product', () => {
    const [frame] = jobs[PROCESS.EDGING].artifacts;
    expect(frame).toEqual({
      artifact_id: 'A-1042-frame',
      file_path: `\\\\site-1\\manufacturing\\esc-1\\${STAGED_FRAME_NAME}`,
      sha256: input.assets[0].sha256,
      content_type: 'model/3mf',
      size_bytes: input.assets[0].size,
      product_id: 'A-1042',
    });
    expect(jobs[PROCESS.MOUNTING].artifacts[0].content_type).toBe('application/json');
  });

  it('sets each station shared settings, and the order its own', () => {
    expect(jobs[PROCESS.EDGING]).toMatchObject({ recipeParameters: { bevel: 'V', polish: true }, unitParameters: { frame_style: 'round-48', pd_mm: 63 } });
    expect(jobs[PROCESS.MOUNTING].unitParameters).toEqual({ lens_material: 'polycarbonate', coating: 'anti-glare', lot_number: 'LOT-4417' });
    expect(jobs[PROCESS.INSPECTING].unitParameters).toMatchObject({ pd_mm: 63, right: { sphere: -1.25 } });
  });
});
