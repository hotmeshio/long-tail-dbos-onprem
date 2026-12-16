import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { planTrial, stageTrialOrder, trialItems } from '../../../../src/activities/trials';
import { trialRunId } from '../../../../src/modules/constants';
import { makeWorkDir, type TempWorkDir } from '../../../helpers/temp-work-dir';

afterEach(() => vi.unstubAllEnvs());

describe('trialItems', () => {
  it('makes two copies per item', () => {
    expect(trialItems('T-1', 1)).toEqual([{ orderId: 'T-1-A', quantity: 1 }]);
    expect(trialItems('T-1', 3)).toEqual([{ orderId: 'T-1-A', quantity: 2 }, { orderId: 'T-1-B', quantity: 1 }]);
    expect(trialItems('T-1', 4)).toEqual([{ orderId: 'T-1-A', quantity: 2 }, { orderId: 'T-1-B', quantity: 2 }]);
  });

  it("gives the trial's add-ons to its first order only, so each order carries its own", () => {
    expect(trialItems('T-1', 3, ['color-inlay'])).toEqual([{ orderId: 'T-1-A', quantity: 2, addons: ['color-inlay'] }, { orderId: 'T-1-B', quantity: 1 }]);
  });
});

describe('planTrial', () => {
  it('settles a new trial id, its units, a seed and the program', async () => {
    const plan = await planTrial({ flavor: 'reprint', units: 3, seed: 11 });
    expect(plan.program.salesOrderId).toMatch(/^T-[0-9A-F]{6}$/);
    expect(plan.program.trialId).toBe(plan.program.salesOrderId);
    expect(plan.program.units).toEqual([1, 2].map((n) => `${plan.program.salesOrderId}-A-${n}`).concat(`${plan.program.salesOrderId}-B-1`));
    expect(plan.program).toMatchObject({ seed: 11, flavor: 'reprint', printer: { rate: 100, kind: 'print-failed' } });
    expect(plan.deadlineMinutes).toBe(60);
  });

  it('picks a seed when none is given, and refuses bad settings', async () => {
    expect(Number.isInteger((await planTrial({ flavor: 'golden' })).program.seed)).toBe(true);
    await expect(planTrial({ flavor: 'golden', units: 9 })).rejects.toThrow('units must be a whole number from 1 to 4');
  });
});

describe('stageTrialOrder', () => {
  let work: TempWorkDir;
  beforeEach(async () => { work = await makeWorkDir(); });
  afterEach(() => work.remove());
  const dir = () => work.path;

  it("writes the trial's files under its run, as a sales order that reports to its trial", async () => {
    vi.stubEnv('WORK_DIR', dir());
    const plan = await planTrial({ flavor: 'golden', units: 1, seed: 1 });
    const order = await stageTrialOrder(plan);
    const runId = trialRunId(plan.program.salesOrderId);
    expect(order).toMatchObject({ salesOrderId: plan.program.salesOrderId, escalationId: runId, trial: true });
    expect(order.items.map((item) => [item.orderId, item.quantity])).toEqual([[`${plan.program.salesOrderId}-A`, 1]]);
    const frame = order.items[0].assets.find((asset) => asset.as === 'frame')!;
    expect(await readFile(join(dir(), runId, frame.name), 'utf8')).toContain(`${plan.program.salesOrderId}-A`);
  });

  it("names the trial's line on its sales order, so its number never picks the line", async () => {
    vi.stubEnv('WORK_DIR', dir());
    expect(await stageTrialOrder(await planTrial({ flavor: 'manual-golden', units: 1, seed: 1 }))).toMatchObject({ line: 'line-02' });
    expect(await stageTrialOrder(await planTrial({ flavor: 'golden', units: 1, seed: 1 }))).toMatchObject({ line: 'line-01' });
  });
});
