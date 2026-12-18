import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as knowledgeActivities from '../../../../src/activities/knowledge';
import { BATCH_HARVEST_WALK_FORM } from '../../../../src/config/forms/harvest-forms';
import { ESCALATION_SUBTYPE, ESCALATION_TYPE, ROLE } from '../../../../src/modules/constants';
import { HARVEST_PHASE, LINE, MANUAL_STEP, WALK_MINUTES } from '../../../../src/modules/manual-line';
import { manualOrder } from '../../../../src/workflows/manual/manual-order';
import { SET_LOOKUPS } from '../../../../src/workflows/manual/set-waits';
import { SO, START_ID, WALKER, done, harvestRead, input, printed, printsAre, started, startWorkflow, steps, waits, walked } from '../../../helpers/manual-order-rig';
import { pinnedAt } from '../../../helpers/pinned';
import { scriptWaits, waitConfig, waitKeys } from '../../../helpers/wait-script';

const start = vi.hoisted(() => vi.fn());
vi.mock('@dbos-inc/dbos-sdk', () => ({ DBOS: { registerWorkflow: vi.fn((fn: unknown) => fn), startWorkflow: vi.fn(() => start) } }));
vi.mock('@hotmeshio/long-tail-dbos', () => ({ conditional: vi.fn() }));
vi.mock('../../../../src/lib/durable', () => ({ proxySteps: vi.fn((activities: unknown) => activities), workflowId: vi.fn(() => 'esc-1-manual') }));
vi.mock('../../../../src/activities/manual', () => ({ printBagLabel: vi.fn(), claimFrames: vi.fn(), readHarvest: vi.fn(), withdrawFrames: vi.fn() }));
vi.mock('../../../../src/activities/knowledge', () => ({ pinLookups: vi.fn() }));

const PRINTS = [{ unitId: 'S-1001-A-1', attempt: 1 }, { unitId: 'S-1001-A-2', attempt: 1 }];
const FACETS = { salesOrderId: SO, bagKey: SO, line: LINE.MANUAL, unitCount: 2, bag: 'new', frameCount: 2, frames: ['S-1001-A-1', 'S-1001-A-2'], printers: ['PRN-005', 'PRN-006'] };
const THEN_DONE = { [`${SO}-3-hand-gluing`]: done, [`${SO}-4-hand-trimming`]: done, [`${SO}-5-hand-inspecting`]: done };

beforeEach(() => {
  for (const mock of [waits(), startWorkflow(), start, ...Object.values(steps())]) mock.mockReset();
  startWorkflow().mockReturnValue(start);
  vi.mocked(knowledgeActivities.pinLookups).mockResolvedValue(pinnedAt(1, ...SET_LOOKUPS));
  steps().claimFrames.mockResolvedValue(2);
  steps().readHarvest.mockResolvedValue(harvestRead());
  printsAre(start, printed('S-1001-A-1', 1, 'PRN-005'), printed('S-1001-A-2', 1, 'PRN-006'));
});

describe("manualOrder's harvest", () => {
  it('parks the start once every frame is printed, asking who will walk it', async () => {
    scriptWaits(waits(), { [`${SO}-2-harvesting`]: started, [`${SO}-2-harvesting-walk-1`]: walked, ...THEN_DONE });
    await manualOrder(input);
    expect(waitConfig(waits(), `${SO}-2-harvesting`)).toEqual(expect.objectContaining({
      role: ROLE.BATCH_HARVESTING,
      type: ESCALATION_TYPE.ROLLUP,
      subtype: ESCALATION_SUBTYPE.BAG,
      description: `${SO} needs harvesting: 2 frames into a new bag`,
      metadata: { ...FACETS, phase: HARVEST_PHASE.START },
      envelope: { formDefaults: { frameCount: 2 } },
      withResolution: true,
    }));
    expect(waitConfig(waits(), `${SO}-2-harvesting`)).not.toHaveProperty('formSchema');
  });

  it('prints the bag label once started, then claims every frame for the walker before the walk opens', async () => {
    scriptWaits(waits(), { [`${SO}-2-harvesting`]: started, [`${SO}-2-harvesting-walk-1`]: walked, ...THEN_DONE });
    await manualOrder(input);
    const { printBagLabel, claimFrames } = steps();
    expect(printBagLabel).toHaveBeenCalledWith({ salesOrderId: SO, unitCount: 2, line: LINE.MANUAL }, 'esc-1-manual-bag-label');
    expect(claimFrames).toHaveBeenCalledWith({ salesOrderId: SO, prints: PRINTS, walker: WALKER });
    const [startCall, walkCall] = waits().mock.invocationCallOrder;
    expect(printBagLabel.mock.invocationCallOrder[0]).toBeGreaterThan(startCall);
    expect(claimFrames.mock.invocationCallOrder[0]).toBeLessThan(walkCall);
  });

  it('opens the walk born claimed by the walker under the start they submitted, with the walk form on the row', async () => {
    scriptWaits(waits(), { [`${SO}-2-harvesting`]: started, [`${SO}-2-harvesting-walk-1`]: walked, ...THEN_DONE });
    await manualOrder(input);
    expect(waitConfig(waits(), `${SO}-2-harvesting-walk-1`)).toMatchObject({
      role: ROLE.BATCH_HARVESTING,
      metadata: { ...FACETS, phase: HARVEST_PHASE.WALK },
      formSchema: BATCH_HARVEST_WALK_FORM,
      assignee: WALKER,
      durationMinutes: WALK_MINUTES,
      parentId: START_ID,
    });
    expect(steps().readHarvest).toHaveBeenCalledWith({ salesOrderId: SO, prints: PRINTS });
  });

  it('parks the walk again for the same walker while a frame is unanswered, claiming the stragglers', async () => {
    steps().readHarvest.mockResolvedValueOnce(harvestRead([], ['S-1001-A-2'])).mockResolvedValueOnce(harvestRead());
    scriptWaits(waits(), { [`${SO}-2-harvesting`]: started, [`${SO}-2-harvesting-walk-1`]: walked, [`${SO}-2-harvesting-walk-2`]: walked, ...THEN_DONE });
    expect((await manualOrder(input)).bagged).toBe(true);
    const again = waitConfig(waits(), `${SO}-2-harvesting-walk-2`);
    expect(again).toMatchObject({ assignee: WALKER, durationMinutes: WALK_MINUTES });
    expect(again).not.toHaveProperty('parentId');
    expect(steps().claimFrames).toHaveBeenCalledTimes(2);
  });

  it('withdraws the open frames and stops the set when the walk is cancelled', async () => {
    scriptWaits(waits(), { [`${SO}-2-harvesting`]: started, [`${SO}-2-harvesting-walk-1`]: null, [`${SO}-3-manual-reviewing`]: false });
    await manualOrder(input).catch(() => undefined);
    expect(steps().withdrawFrames).toHaveBeenCalledWith({ salesOrderId: SO });
    expect(steps().readHarvest).not.toHaveBeenCalled();
    expect(waitKeys(waits())).toContain(`${SO}-3-manual-reviewing`);
    expect(waitConfig(waits(), `${SO}-3-manual-reviewing`).metadata.stoppedAt).toBe(MANUAL_STEP.HARVESTING);
  });
});
