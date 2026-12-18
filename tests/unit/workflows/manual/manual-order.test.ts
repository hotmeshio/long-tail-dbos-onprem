import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as knowledgeActivities from '../../../../src/activities/knowledge';
import { MANUAL_STEP } from '../../../../src/modules/manual-line';
import { framePrintWorkflow } from '../../../../src/workflows/manual/frame-print';
import { manualOrder } from '../../../../src/workflows/manual/manual-order';
import { SET_LOOKUPS } from '../../../../src/workflows/manual/set-waits';
import { SO, WALKER, done, harvestRead, input, printed, printsAre, started, startWorkflow, steps, waits, walked } from '../../../helpers/manual-order-rig';
import { pinnedAt } from '../../../helpers/pinned';
import { scriptWaits, waitConfig, waitKeys } from '../../../helpers/wait-script';

const start = vi.hoisted(() => vi.fn());
vi.mock('@dbos-inc/dbos-sdk', () => ({ DBOS: { registerWorkflow: vi.fn((fn: unknown) => fn), startWorkflow: vi.fn(() => start) } }));
vi.mock('@hotmeshio/long-tail-dbos', () => ({ conditional: vi.fn() }));
vi.mock('../../../../src/lib/durable', () => ({ proxySteps: vi.fn((activities: unknown) => activities), workflowId: vi.fn(() => 'esc-1-manual') }));
vi.mock('../../../../src/activities/manual', () => ({ printBagLabel: vi.fn(), claimFrames: vi.fn(), readHarvest: vi.fn(), withdrawFrames: vi.fn() }));
vi.mock('../../../../src/activities/knowledge', () => ({ pinLookups: vi.fn() }));

const PINNED = pinnedAt(1, ...SET_LOOKUPS);

beforeEach(() => {
  for (const mock of [waits(), startWorkflow(), start, ...Object.values(steps())]) mock.mockReset();
  startWorkflow().mockReturnValue(start);
  vi.mocked(knowledgeActivities.pinLookups).mockResolvedValue(PINNED);
  steps().claimFrames.mockResolvedValue(2);
  steps().readHarvest.mockResolvedValue(harvestRead());
  steps().withdrawFrames.mockResolvedValue(0);
});

describe('manualOrder', () => {
  it('prints every frame, walks the harvest into a new bag, and passes gluing, trimming and quality inspecting', async () => {
    printsAre(start, printed('S-1001-A-1', 1, 'PRN-005'), printed('S-1001-A-2', 1, 'PRN-006'));
    scriptWaits(waits(), {
      [`${SO}-2-harvesting`]: started, [`${SO}-2-harvesting-walk-1`]: walked,
      [`${SO}-3-hand-gluing`]: done, [`${SO}-4-hand-trimming`]: done, [`${SO}-5-hand-inspecting`]: done,
    });
    const result = await manualOrder(input);
    expect(result).toEqual({ salesOrderId: SO, bagged: true, units: ['S-1001-A-1', 'S-1001-A-2'], step: MANUAL_STEP.DONE });
    expect(startWorkflow().mock.calls).toEqual([
      [framePrintWorkflow, { workflowID: 'esc-1-manual-S-1001-A-1-1' }],
      [framePrintWorkflow, { workflowID: 'esc-1-manual-S-1001-A-2-1' }],
    ]);
    expect(start.mock.calls[0][0]).toMatchObject({ unitId: 'S-1001-A-1', attempt: 1, serialNumber: 'PRN-005' });
    expect(waitKeys(waits())).toEqual([
      `${SO}-2-harvesting`, `${SO}-2-harvesting-walk-1`, `${SO}-3-hand-gluing`, `${SO}-4-hand-trimming`, `${SO}-5-hand-inspecting`,
    ]);
  });

  it('prints frames turned down again as their own harvest, into the bag waiting by printing, with no new label', async () => {
    printsAre(start, printed('S-1001-A-1', 1, 'PRN-005'), printed('S-1001-A-2', 1, 'PRN-006'), printed('S-1001-A-2', 2, 'PRN-007'));
    steps().readHarvest.mockResolvedValueOnce(harvestRead(['S-1001-A-2'])).mockResolvedValueOnce(harvestRead());
    scriptWaits(waits(), {
      [`${SO}-2-harvesting`]: started, [`${SO}-2-harvesting-walk-1`]: walked,
      [`${SO}-4-harvesting`]: started, [`${SO}-4-harvesting-walk-1`]: walked,
      [`${SO}-5-hand-gluing`]: done, [`${SO}-6-hand-trimming`]: done, [`${SO}-7-hand-inspecting`]: done,
    });
    expect((await manualOrder(input)).bagged).toBe(true);
    expect(startWorkflow().mock.calls[2]).toEqual([framePrintWorkflow, { workflowID: 'esc-1-manual-S-1001-A-2-2' }]);
    expect(start.mock.calls[2][0]).not.toHaveProperty('serialNumber');
    expect(waitConfig(waits(), `${SO}-4-harvesting`)).toMatchObject({
      description: `${SO} needs harvesting: 1 frame, add to the bag by printing`,
      metadata: { bag: 'existing', frameCount: 1, frames: ['S-1001-A-2'], printers: ['PRN-007'] },
    });
    expect(steps().claimFrames).toHaveBeenLastCalledWith({ salesOrderId: SO, prints: [{ unitId: 'S-1001-A-2', attempt: 2 }], walker: WALKER });
    expect(steps().printBagLabel).toHaveBeenCalledTimes(1);
  });

  it('stops the set for manual reviewing when its harvest is cancelled, withdrawing its open frames', async () => {
    printsAre(start, printed('S-1001-A-1', 1, 'PRN-005'), printed('S-1001-A-2', 1, 'PRN-006'));
    scriptWaits(waits(), {
      [`${SO}-2-harvesting`]: null,
      [`${SO}-3-manual-reviewing`]: { next: MANUAL_STEP.GLUING }, [`${SO}-4-hand-gluing`]: done, [`${SO}-5-hand-trimming`]: done, [`${SO}-6-hand-inspecting`]: done,
    });
    await manualOrder(input);
    expect(steps().withdrawFrames).toHaveBeenCalledWith({ salesOrderId: SO });
    expect(steps().printBagLabel).not.toHaveBeenCalled();
    expect(waitConfig(waits(), `${SO}-3-manual-reviewing`).metadata).toMatchObject({ stoppedAt: MANUAL_STEP.HARVESTING });
  });
});
