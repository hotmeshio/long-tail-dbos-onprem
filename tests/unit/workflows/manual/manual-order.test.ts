import { DBOS } from '@dbos-inc/dbos-sdk';
import { conditional } from '@hotmeshio/long-tail-dbos';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import * as knowledgeActivities from '../../../../src/activities/knowledge';
import * as manualActivities from '../../../../src/activities/manual';
import { HARVEST_FORM } from '../../../../src/config/manual-forms';
import { ESCALATION_SUBTYPE, ESCALATION_TYPE, ROLE, ROW_TYPE } from '../../../../src/modules/constants';
import { LINE, MANUAL_STEP, NOT_PICKED_CODE, SET_OUTCOME, handPickKey } from '../../../../src/modules/manual-line';
import { framePrintWorkflow } from '../../../../src/workflows/manual/frame-print';
import { manualOrder } from '../../../../src/workflows/manual/manual-order';
import { SET_LOOKUPS } from '../../../../src/workflows/manual/set-waits';
import { PROFILE, stagedItem } from '../../../helpers/sales-order-fixtures';
import { pinnedAt } from '../../../helpers/pinned';
import { scriptWaits, waitConfig, waitKeys } from '../../../helpers/wait-script';

const start = vi.hoisted(() => vi.fn());
vi.mock('@dbos-inc/dbos-sdk', () => ({ DBOS: { registerWorkflow: vi.fn((fn: unknown) => fn), startWorkflow: vi.fn(() => start) } }));
vi.mock('@hotmeshio/long-tail-dbos', () => ({ conditional: vi.fn() }));
vi.mock('../../../../src/lib/durable', () => ({ proxySteps: vi.fn((activities: unknown) => activities), workflowId: vi.fn(() => 'esc-1-manual') }));
vi.mock('../../../../src/activities/manual', () => ({ printBagLabel: vi.fn(), relayHandPick: vi.fn() }));
vi.mock('../../../../src/activities/knowledge', () => ({ pinLookups: vi.fn() }));

const waits = conditional as unknown as Mock;
const startWorkflow = DBOS.startWorkflow as unknown as Mock;
const printBagLabel = vi.mocked(manualActivities.printBagLabel);
const relayHandPick = vi.mocked(manualActivities.relayHandPick);
const PINNED = pinnedAt(1, ...SET_LOOKUPS);
const SO = 'S-1001';
const frames = [
  { unitId: 'S-1001-A-1', item: stagedItem('S-1001-A', 2), serialNumber: 'PRN-005' },
  { unitId: 'S-1001-A-2', item: stagedItem('S-1001-A', 2), serialNumber: 'PRN-006' },
];
const input = { escalationId: 'esc-1', salesOrderId: SO, profile: PROFILE, line: LINE.MANUAL, frames };
const done = { outcome: SET_OUTCOME.DONE, checks: { x: true } };

/** Each frame's print run answers with the print it made, in the order the runs started. */
function printsAre(...results: Array<Record<string, unknown>>) {
  for (const result of results) start.mockResolvedValueOnce({ getResult: async () => result });
}
const printed = (unitId: string, attempt: number, serialNumber: string) => ({ unitId, attempt, printed: true, serialNumber });

beforeEach(() => {
  for (const mock of [waits, startWorkflow, start, printBagLabel, relayHandPick]) mock.mockReset();
  startWorkflow.mockReturnValue(start);
  vi.mocked(knowledgeActivities.pinLookups).mockResolvedValue(PINNED);
  relayHandPick.mockResolvedValue(true);
});

describe('manualOrder', () => {
  it('prints every frame, harvests the set into a new bag, and passes gluing, trimming and quality inspecting', async () => {
    printsAre(printed('S-1001-A-1', 1, 'PRN-005'), printed('S-1001-A-2', 1, 'PRN-006'));
    scriptWaits(waits, { [`${SO}-2-harvesting`]: { failed: [] }, [`${SO}-3-gluing`]: done, [`${SO}-4-trimming`]: done, [`${SO}-5-quality-inspecting`]: done });
    const result = await manualOrder(input);
    expect(result).toEqual({ salesOrderId: SO, bagged: true, units: ['S-1001-A-1', 'S-1001-A-2'], step: MANUAL_STEP.DONE });
    expect(startWorkflow.mock.calls).toEqual([
      [framePrintWorkflow, { workflowID: 'esc-1-manual-S-1001-A-1-1' }],
      [framePrintWorkflow, { workflowID: 'esc-1-manual-S-1001-A-2-1' }],
    ]);
    expect(start.mock.calls[0][0]).toMatchObject({ unitId: 'S-1001-A-1', attempt: 1, serialNumber: 'PRN-005', line: LINE.MANUAL });
    expect(waitKeys(waits)).toEqual([`${SO}-2-harvesting`, `${SO}-3-gluing`, `${SO}-4-trimming`, `${SO}-5-quality-inspecting`]);
  });

  it('prints the bag label before the first harvest, and asks the harvester for the whole set', async () => {
    printsAre(printed('S-1001-A-1', 1, 'PRN-005'), printed('S-1001-A-2', 1, 'PRN-006'));
    scriptWaits(waits, { [`${SO}-2-harvesting`]: null, [`${SO}-3-manual-reviewing`]: false });
    await manualOrder(input).catch(() => undefined);
    expect(printBagLabel).toHaveBeenCalledWith({ salesOrderId: SO, unitCount: 2, line: LINE.MANUAL }, 'esc-1-manual-bag-label');
    expect(printBagLabel.mock.invocationCallOrder[0]).toBeLessThan(waits.mock.invocationCallOrder[0]);
    expect(waitConfig(waits, `${SO}-2-harvesting`)).toMatchObject({
      role: ROLE.HARVESTING,
      type: ESCALATION_TYPE.ROLLUP,
      subtype: ESCALATION_SUBTYPE.BAG,
      description: `${SO} needs harvesting: 2 frames into a new bag`,
      metadata: { salesOrderId: SO, bagKey: SO, line: LINE.MANUAL, unitCount: 2, bag: 'new', frames: ['S-1001-A-1', 'S-1001-A-2'], printers: ['PRN-005', 'PRN-006'] },
      envelope: { frames: [{ value: 'S-1001-A-1', label: 'S-1001-A-1' }, { value: 'S-1001-A-2', label: 'S-1001-A-2' }] },
      formSchema: HARVEST_FORM,
      lookups: [
        { domain: 'manual-line', key: 'checks-harvesting', version: 1, as: 'checks' },
        { domain: 'manual-line', key: 'print-fails', version: 1, as: 'printFails' },
        { domain: 'printer', key: 'service-reasons', version: 1, as: 'serviceReasons' },
      ],
    });
  });

  it('tells each printer what the harvester said: keep printing, or go for repair', async () => {
    printsAre(printed('S-1001-A-1', 1, 'PRN-005'), printed('S-1001-A-2', 1, 'PRN-006'));
    scriptWaits(waits, {
      [`${SO}-2-harvesting`]: { failed: [], repair: ['PRN-006'], repairReason: 'nozzle-clog' },
      [`${SO}-3-gluing`]: done, [`${SO}-4-trimming`]: done, [`${SO}-5-quality-inspecting`]: done,
    });
    await manualOrder(input);
    expect(relayHandPick.mock.calls).toEqual([
      [handPickKey('S-1001-A-1', 1), { failed: false, repair: false, reason: 'nozzle-clog' }],
      [handPickKey('S-1001-A-2', 1), { failed: false, repair: true, reason: 'nozzle-clog' }],
    ]);
  });

  it('prints a failed frame again while the bag waits by printing, then adds it to that bag without a new label', async () => {
    printsAre(printed('S-1001-A-1', 1, 'PRN-005'), printed('S-1001-A-2', 1, 'PRN-006'), printed('S-1001-A-2', 2, 'PRN-007'));
    scriptWaits(waits, {
      [`${SO}-2-harvesting`]: { failed: ['S-1001-A-2'], failReason: 'warping' },
      [`${SO}-4-harvesting`]: { failed: [] },
      [`${SO}-5-gluing`]: done, [`${SO}-6-trimming`]: done, [`${SO}-7-quality-inspecting`]: done,
    });
    expect((await manualOrder(input)).bagged).toBe(true);
    expect(startWorkflow.mock.calls[2]).toEqual([framePrintWorkflow, { workflowID: 'esc-1-manual-S-1001-A-2-2' }]);
    expect(start.mock.calls[2][0]).toMatchObject({ unitId: 'S-1001-A-2', attempt: 2 });
    expect(start.mock.calls[2][0]).not.toHaveProperty('serialNumber');
    expect(relayHandPick).toHaveBeenCalledWith(handPickKey('S-1001-A-2', 1), expect.objectContaining({ failed: true }));
    expect(waitConfig(waits, `${SO}-4-harvesting`)).toMatchObject({
      description: `${SO} needs harvesting: 1 frame, add to the bag by printing`,
      metadata: { bag: 'existing', frames: ['S-1001-A-2'], printers: ['PRN-007'] },
      envelope: { frames: [{ value: 'S-1001-A-2', label: 'S-1001-A-2 (print 2)' }] },
    });
    expect(printBagLabel).toHaveBeenCalledTimes(1);
  });

  it('sends every printer to servicing when the harvest never happened', async () => {
    printsAre(printed('S-1001-A-1', 1, 'PRN-005'), printed('S-1001-A-2', 1, 'PRN-006'));
    scriptWaits(waits, { [`${SO}-2-harvesting`]: null, [`${SO}-3-manual-reviewing`]: { next: ROLE.GLUING }, [`${SO}-4-gluing`]: done, [`${SO}-5-trimming`]: done, [`${SO}-6-quality-inspecting`]: done });
    await manualOrder(input);
    expect(relayHandPick.mock.calls.map(([, pick]) => pick)).toEqual([{ repair: true, reason: NOT_PICKED_CODE }, { repair: true, reason: NOT_PICKED_CODE }]);
  });
});
