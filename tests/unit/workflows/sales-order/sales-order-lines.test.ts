import { DBOS } from '@dbos-inc/dbos-sdk';
import { conditional } from '@hotmeshio/long-tail-dbos';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import * as assetActivities from '../../../../src/activities/order/assets';
import * as planActivities from '../../../../src/activities/order/plan';
import { ORDER_STATUS, collateKey, prioritizeKey } from '../../../../src/modules/constants';
import { LINE, manualOrderRunId } from '../../../../src/modules/manual-line';
import { manualOrderWorkflow } from '../../../../src/workflows/manual/manual-order';
import { orderPipelineWorkflow } from '../../../../src/workflows/order/order-pipeline';
import { reportToCloud } from '../../../../src/workflows/sales-order/report';
import { salesOrderPipeline } from '../../../../src/workflows/sales-order/sales-order-pipeline';
import { PROFILE, salesOrderInput } from '../../../helpers/sales-order-fixtures';
import { scriptWaits, waitConfig } from '../../../helpers/wait-script';

const handle = vi.hoisted(() => ({ getResult: vi.fn() }));
const start = vi.hoisted(() => vi.fn());
vi.mock('@dbos-inc/dbos-sdk', () => ({
  DBOS: { registerWorkflow: vi.fn((fn: unknown) => fn), startWorkflow: vi.fn(() => start) },
}));
vi.mock('@hotmeshio/long-tail-dbos', () => ({ conditional: vi.fn() }));
vi.mock('../../../../src/lib/durable', () => ({ proxySteps: vi.fn((activities: unknown) => activities), workflowId: vi.fn(() => 'esc-1') }));
vi.mock('../../../../src/activities/order/plan', () => ({ planOrder: vi.fn(), planSalesOrder: vi.fn() }));
vi.mock('../../../../src/activities/order/assets', () => ({ verifyAssets: vi.fn(), cleanWorkDir: vi.fn() }));
vi.mock('../../../../src/workflows/sales-order/report', () => ({ reportToCloud: vi.fn() }));

const waits = conditional as unknown as Mock;
const startWorkflow = DBOS.startWorkflow as unknown as Mock;
const report = vi.mocked(reportToCloud);
const UNITS = ['A-1042-1', 'A-1042-2', 'A-1043-1'];
const PRINTERS = ['PRN-005', 'PRN-006', 'PRN-007'];

/** A sales order whose number picks its line, with the printers its line gives it. */
function runOn(salesOrderId: string, line: string, overrides = {}) {
  scriptWaits(waits, {
    [prioritizeKey(salesOrderId)]: { line, printers: PRINTERS },
    [collateKey(salesOrderId)]: { $trigger: 'count', $accumulated: UNITS.map((itemKey) => ({ itemKey })) },
  });
  return salesOrderPipeline(salesOrderInput({ salesOrderId, ...overrides }));
}

beforeEach(() => {
  for (const mock of [waits, startWorkflow, start, handle.getResult, report]) mock.mockReset();
  startWorkflow.mockReturnValue(start);
  start.mockResolvedValue(handle);
  vi.mocked(planActivities.planSalesOrder).mockResolvedValue({ site: 'site-1', report: { baseSeconds: 5, capSeconds: 60 } });
  vi.mocked(assetActivities.verifyAssets).mockResolvedValue({ verified: true } as never);
  report.mockResolvedValue(ORDER_STATUS.REPORTED);
});

describe('salesOrderPipeline on two lines', () => {
  it('makes an odd sales order on the automated line, one run per unit', async () => {
    await runOn('S-1001', LINE.AUTOMATED);
    expect(waitConfig(waits, prioritizeKey('S-1001')).metadata).toMatchObject({ line: LINE.AUTOMATED });
    expect(startWorkflow.mock.calls.every(([workflow]) => workflow === orderPipelineWorkflow)).toBe(true);
  });

  it('makes an even sales order on the manual line, as one set in one run', async () => {
    handle.getResult.mockResolvedValue({ salesOrderId: 'S-1002', bagged: true, units: UNITS, step: 'done' });
    await runOn('S-1002', LINE.MANUAL);
    expect(waitConfig(waits, prioritizeKey('S-1002')).metadata).toMatchObject({ line: LINE.MANUAL });
    expect(startWorkflow).toHaveBeenCalledTimes(1);
    expect(startWorkflow).toHaveBeenCalledWith(manualOrderWorkflow, { workflowID: manualOrderRunId('esc-1') });
    expect(start).toHaveBeenCalledWith({
      escalationId: 'esc-1001',
      salesOrderId: 'S-1002',
      profile: PROFILE,
      line: LINE.MANUAL,
      frames: UNITS.map((unitId, i) => expect.objectContaining({ unitId, serialNumber: PRINTERS[i] })),
    });
  });

  it('reports a manual set to the cloud exactly as the automated line reports a bag', async () => {
    handle.getResult.mockResolvedValue({ salesOrderId: 'S-1002', bagged: true, units: UNITS, step: 'done' });
    await runOn('S-1002', LINE.MANUAL);
    const manual = report.mock.calls[0][2];
    report.mockClear();
    await runOn('S-1003', LINE.AUTOMATED, { line: LINE.AUTOMATED });
    const automated = report.mock.calls[0][2];
    expect(manual).toEqual({ completed: true, site: 'site-1', salesOrderId: 'S-1002', bagKey: 'S-1002', units: UNITS });
    expect(Object.keys(manual).sort()).toEqual(Object.keys(automated).sort());
  });

  it('reports a set that stopped short as not completed, with where it stopped', async () => {
    handle.getResult.mockResolvedValue({ salesOrderId: 'S-1002', bagged: false, units: UNITS, step: 'manual-reviewing', reason: 'the gluing wait expired' });
    await runOn('S-1002', LINE.MANUAL);
    expect(report.mock.calls[0][2]).toEqual({
      completed: false, site: 'site-1', salesOrderId: 'S-1002', units: [], notes: 'S-1002 stopped at manual-reviewing: the gluing wait expired',
    });
  });

  it('keeps a sales order that names its line on that line, whatever its number', async () => {
    await runOn('S-1002', LINE.AUTOMATED, { line: LINE.AUTOMATED });
    expect(waitConfig(waits, prioritizeKey('S-1002')).metadata).toMatchObject({ line: LINE.AUTOMATED });
    expect(startWorkflow).not.toHaveBeenCalledWith(manualOrderWorkflow, expect.anything());
  });
});
