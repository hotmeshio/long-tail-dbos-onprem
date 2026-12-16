import { DBOS } from '@dbos-inc/dbos-sdk';
import { conditional } from '@hotmeshio/long-tail-dbos';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import * as assetActivities from '../../../../src/activities/order/assets';
import * as planActivities from '../../../../src/activities/order/plan';
import {
  ESCALATION_SUBTYPE, ESCALATION_TYPE, ORDER_STATUS, ROLE, WAIT_TIMEOUT, collateKey, prioritizeKey, unitWorkflowId,
} from '../../../../src/modules/constants';
import { orderPipelineWorkflow } from '../../../../src/workflows/order/order-pipeline';
import { reportToCloud } from '../../../../src/workflows/sales-order/report';
import { salesOrderPipeline, unitsOf } from '../../../../src/workflows/sales-order/sales-order-pipeline';
import { LINE, PROFILE, SALES_ORDER_ID, salesOrderInput, stagedItem } from '../../../helpers/sales-order-fixtures';
import { scriptWaits, waitConfig, waitKeys } from '../../../helpers/wait-script';

const startUnit = vi.hoisted(() => vi.fn());
vi.mock('@dbos-inc/dbos-sdk', () => ({
  DBOS: { registerWorkflow: vi.fn((fn: unknown) => fn), startWorkflow: vi.fn(() => startUnit) },
}));
vi.mock('@hotmeshio/long-tail-dbos', () => ({ conditional: vi.fn() }));
vi.mock('../../../../src/lib/durable', () => ({ proxySteps: vi.fn((activities: unknown) => activities), workflowId: vi.fn(() => 'esc-1001') }));
vi.mock('../../../../src/activities/order/plan', () => ({ planOrder: vi.fn(), planSalesOrder: vi.fn() }));
vi.mock('../../../../src/activities/order/assets', () => ({ verifyAssets: vi.fn(), cleanWorkDir: vi.fn() }));
vi.mock('../../../../src/workflows/sales-order/report', () => ({ reportToCloud: vi.fn() }));

const waits = conditional as unknown as Mock;
const startWorkflow = DBOS.startWorkflow as unknown as Mock;
const planSalesOrder = vi.mocked(planActivities.planSalesOrder);
const verifyAssets = vi.mocked(assetActivities.verifyAssets);
const cleanWorkDir = vi.mocked(assetActivities.cleanWorkDir);
const report = vi.mocked(reportToCloud);

// Named on the automated line; the line a sales order number picks is tested in sales-order-lines.test.ts.
const input = salesOrderInput({ line: LINE });
const UNITS = ['A-1042-1', 'A-1042-2', 'A-1043-1'];
const PRINTERS = ['PRN-001', 'PRN-002', 'PRN-003'];
const PLAN = { site: 'site-1', report: { baseSeconds: 5, capSeconds: 60 } };
const PRIORITIZE = prioritizeKey(SALES_ORDER_ID);
const COLLATE = collateKey(SALES_ORDER_ID);
const bag = (unitIds: string[], trigger = 'count') => ({ $trigger: trigger, $accumulated: unitIds.map((itemKey) => ({ itemKey, at: 'now' })) });

beforeEach(() => {
  for (const mock of [waits, startWorkflow, startUnit, planSalesOrder, verifyAssets, cleanWorkDir, report]) mock.mockReset();
  startWorkflow.mockReturnValue(startUnit);
  planSalesOrder.mockResolvedValue(PLAN);
  verifyAssets.mockResolvedValue({ verified: true } as Awaited<ReturnType<typeof assetActivities.verifyAssets>>);
  report.mockResolvedValue(ORDER_STATUS.REPORTED);
  scriptWaits(waits, { [PRIORITIZE]: { line: LINE, printers: PRINTERS }, [COLLATE]: bag(UNITS) });
});

describe('unitsOf', () => {
  it('expands each item into one unit per copy, in item order', () => {
    expect(unitsOf(input.items).map((unit) => unit.unitId)).toEqual(UNITS);
    expect(unitsOf([stagedItem('B-1', 1)])[0].item.orderId).toBe('B-1');
  });
});

describe('salesOrderPipeline', () => {
  it('asks for one printer per unit with the sales order profile', async () => {
    await salesOrderPipeline(input);
    expect(waitConfig(waits, PRIORITIZE)).toMatchObject({
      role: ROLE.PRIORITIZING,
      type: ESCALATION_TYPE.DEMAND,
      subtype: ESCALATION_SUBTYPE.SALES_ORDER,
      metadata: { ownerId: SALES_ORDER_ID, salesOrderId: SALES_ORDER_ID, printers: 3, ...PROFILE, line: LINE, reprint: false },
    });
  });

  it('starts one unit run per reserved printer, on the reserved line', async () => {
    await salesOrderPipeline(input);
    expect(startWorkflow.mock.calls).toEqual(UNITS.map((unitId) => [orderPipelineWorkflow, { workflowID: unitWorkflowId('esc-1001', unitId) }]));
    expect(startUnit.mock.calls.map(([unit]) => [unit.unitId, unit.serialNumber, unit.line])).toEqual(
      UNITS.map((unitId, i) => [unitId, PRINTERS[i], LINE]),
    );
    expect(startUnit.mock.calls[2][0]).toMatchObject({ escalationId: 'esc-1001', salesOrderId: SALES_ORDER_ID, profile: PROFILE, item: { orderId: 'A-1043' } });
  });

  it('opens the bag after the units start, counting every unit', async () => {
    await salesOrderPipeline(input);
    expect(waitKeys(waits)).toEqual([PRIORITIZE, COLLATE]);
    expect(startUnit.mock.invocationCallOrder[2]).toBeLessThan(waits.mock.invocationCallOrder[1]);
    expect(waitConfig(waits, COLLATE)).toMatchObject({
      role: ROLE.COLLATING,
      type: ESCALATION_TYPE.ROLLUP,
      subtype: ESCALATION_SUBTYPE.COLLATING,
      description: `${SALES_ORDER_ID} is collating 3 units`,
      metadata: { salesOrderId: SALES_ORDER_ID, bagKey: SALES_ORDER_ID, unitCount: 3 },
      data: { salesOrderId: SALES_ORDER_ID, units: UNITS },
      accumulate: { max: 3 },
      timeout: WAIT_TIMEOUT.COLLATE,
    });
  });

  it('reports a full bag as completed, then releases the disk', async () => {
    const result = await salesOrderPipeline(input);
    const outcome = { completed: true, site: 'site-1', salesOrderId: SALES_ORDER_ID, bagKey: SALES_ORDER_ID, units: UNITS };
    expect(report).toHaveBeenCalledWith(input, PLAN, outcome);
    expect(result).toEqual({ salesOrderId: SALES_ORDER_ID, status: ORDER_STATUS.REPORTED, outcome });
    expect(cleanWorkDir).toHaveBeenCalledWith('esc-1001');
    expect(report.mock.invocationCallOrder[0]).toBeLessThan(cleanWorkDir.mock.invocationCallOrder[0]);
  });

  it('reports a bag that closed short as not completed, with the units it holds', async () => {
    scriptWaits(waits, { [PRIORITIZE]: { line: LINE, printers: PRINTERS }, [COLLATE]: bag(UNITS.slice(0, 2), 'timeout') });
    await salesOrderPipeline(input);
    expect(report.mock.calls[0][2]).toEqual({
      completed: false, site: 'site-1', salesOrderId: SALES_ORDER_ID, units: UNITS.slice(0, 2), notes: `${SALES_ORDER_ID} bagged 2 of 3 units`,
    });
  });

  it('reports an expired bag as not completed', async () => {
    scriptWaits(waits, { [PRIORITIZE]: { line: LINE, printers: PRINTERS }, [COLLATE]: false });
    await salesOrderPipeline(input);
    expect(report.mock.calls[0][2]).toMatchObject({ completed: false, units: [], notes: `${SALES_ORDER_ID} bagged 0 of 3 units` });
  });

  it("stops before reserving when an item's files differ from what it declares", async () => {
    verifyAssets.mockResolvedValueOnce({ verified: true } as never).mockResolvedValueOnce({ verified: false, detail: 'sha256 mismatch' } as never);
    await salesOrderPipeline(input);
    expect(verifyAssets).toHaveBeenNthCalledWith(2, 'esc-1001', input.items[1].assets);
    expect(waits).not.toHaveBeenCalled();
    expect(report.mock.calls[0][2]).toEqual({ completed: false, site: 'site-1', salesOrderId: SALES_ORDER_ID, notes: 'A-1043: sha256 mismatch' });
    expect(cleanWorkDir).toHaveBeenCalledWith('esc-1001');
  });

  it('starts no unit when the request for printers ends without them', async () => {
    scriptWaits(waits, { [PRIORITIZE]: null });
    await salesOrderPipeline(input);
    expect(startWorkflow).not.toHaveBeenCalled();
    expect(report.mock.calls[0][2]).toEqual({ completed: false, site: 'site-1', salesOrderId: SALES_ORDER_ID, notes: `${SALES_ORDER_ID} was not given 3 printers` });
  });

  it('starts no unit when fewer printers came back than units', async () => {
    scriptWaits(waits, { [PRIORITIZE]: { line: LINE, printers: PRINTERS.slice(0, 2) } });
    await salesOrderPipeline(input);
    expect(startWorkflow).not.toHaveBeenCalled();
    expect(report.mock.calls[0][2].completed).toBe(false);
  });
});
