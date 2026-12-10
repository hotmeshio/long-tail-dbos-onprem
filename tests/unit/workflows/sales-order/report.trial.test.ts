import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as trialActivities from '../../../../src/activities/trials/report-trial';
import { sleepSeconds } from '../../../../src/lib/durable';
import { ORDER_STATUS } from '../../../../src/modules/constants';
import type { ManufacturingOutcome } from '../../../../src/types/manufacturing';
import { reportToTrial } from '../../../../src/workflows/sales-order/report';
import { salesOrderPlan } from '../../../helpers/order-plan-fixture';

vi.mock('@hotmeshio/long-tail-dbos', () => ({ conditional: vi.fn() }));
vi.mock('../../../../src/lib/durable', () => ({
  STEP_ONCE: { retriesAllowed: false },
  proxySteps: vi.fn((activities: unknown) => activities),
  sleepSeconds: vi.fn(),
}));
vi.mock('../../../../src/activities/cloud/report-outcome', () => ({ reportOutcome: vi.fn() }));
vi.mock('../../../../src/activities/trials/report-trial', () => ({ reportTrial: vi.fn() }));

const reportTrial = vi.mocked(trialActivities.reportTrial);
const sleeps = vi.mocked(sleepSeconds);
const OUTCOME: ManufacturingOutcome = { completed: true, site: 'site-1', salesOrderId: 'T-1', bagKey: 'T-1', units: ['T-1-A-1'] };

beforeEach(() => {
  reportTrial.mockReset();
  sleeps.mockReset();
});

describe('reportToTrial', () => {
  it("resolves the trial's row with the outcome, with no sleep", async () => {
    reportTrial.mockResolvedValueOnce(true);
    expect(await reportToTrial('T-1', salesOrderPlan(), OUTCOME)).toBe(ORDER_STATUS.TRIAL);
    expect(reportTrial).toHaveBeenCalledWith('T-1', OUTCOME);
    expect(sleeps).not.toHaveBeenCalled();
  });

  it('looks again, sleeping longer each time, until the row is open', async () => {
    reportTrial.mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    expect(await reportToTrial('T-1', salesOrderPlan(), OUTCOME)).toBe(ORDER_STATUS.TRIAL);
    expect(sleeps.mock.calls).toEqual([[5], [10]]);
  });

  it('closes the report when the trial stopped waiting', async () => {
    reportTrial.mockResolvedValue(false);
    expect(await reportToTrial('T-1', salesOrderPlan(), OUTCOME)).toBe(ORDER_STATUS.CLOSED);
    expect(reportTrial).toHaveBeenCalledTimes(10);
  });
});
