import { DBOS } from '@dbos-inc/dbos-sdk';
import { conditional } from '@hotmeshio/long-tail-dbos';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import * as planActivities from '../../../../src/activities/trials/plan-trial';
import * as programActivities from '../../../../src/activities/trials/program';
import * as summaryActivities from '../../../../src/activities/trials/summarize-trial';
import { ESCALATION_TYPE, ROLE, trialKey } from '../../../../src/modules/constants';
import { salesOrderPipelineWorkflow } from '../../../../src/workflows/sales-order/sales-order-pipeline';
import { floorTrial } from '../../../../src/workflows/trial/floor-trial';
import { trialProgram } from '../../../helpers/trial-program';
import { scriptWaits, waitConfig } from '../../../helpers/wait-script';

const startOrder = vi.hoisted(() => vi.fn());
vi.mock('@dbos-inc/dbos-sdk', () => ({ DBOS: { registerWorkflow: vi.fn((fn: unknown) => fn), startWorkflow: vi.fn(() => startOrder) } }));
vi.mock('@hotmeshio/long-tail-dbos', () => ({ conditional: vi.fn() }));
vi.mock('../../../../src/lib/durable', () => ({ proxySteps: vi.fn((activities: unknown) => activities) }));
vi.mock('../../../../src/activities/escalations/needs', () => ({ stamp: vi.fn(async () => '2026-12-10T12:00:00.000Z') }));
vi.mock('../../../../src/activities/trials/plan-trial', () => ({ planTrial: vi.fn(), stageTrialOrder: vi.fn() }));
vi.mock('../../../../src/activities/trials/program', () => ({ checkTrialFloor: vi.fn(), publishProgram: vi.fn(), clearProgram: vi.fn() }));
vi.mock('../../../../src/activities/trials/summarize-trial', () => ({ summarizeTrial: vi.fn() }));
vi.mock('../../../../src/workflows/sales-order/sales-order-pipeline', () => ({ salesOrderPipelineWorkflow: vi.fn() }));

const waits = conditional as unknown as Mock;
const startWorkflow = DBOS.startWorkflow as unknown as Mock;
const { planTrial, stageTrialOrder } = vi.mocked(planActivities);
const { checkTrialFloor, publishProgram, clearProgram } = vi.mocked(programActivities);
const summarizeTrial = vi.mocked(summaryActivities.summarizeTrial);

const program = trialProgram({ flavor: 'reprint', units: ['T-1-A-1', 'T-1-A-2'] });
const ORDER = { salesOrderId: 'T-1', escalationId: 'trial-T-1', trial: true } as never;
const REPORT = { trialId: 'T-1', verdict: 'shipped' } as never;
const KEY = trialKey('T-1');

beforeEach(() => {
  for (const mock of [waits, startWorkflow, startOrder, planTrial, stageTrialOrder, checkTrialFloor, publishProgram, clearProgram, summarizeTrial]) mock.mockReset();
  startWorkflow.mockReturnValue(startOrder);
  planTrial.mockResolvedValue({ program, items: [], deadlineMinutes: 45 });
  stageTrialOrder.mockResolvedValue(ORDER);
  summarizeTrial.mockResolvedValue(REPORT);
  scriptWaits(waits, { [KEY]: { completed: true, site: 'site-1', salesOrderId: 'T-1' } });
});

describe('floorTrial', () => {
  it('checks the floor, plans from the form or a bare call, retains the program, and starts the sales order as intake does', async () => {
    expect(await floorTrial({ data: { flavor: 'reprint', units: 2 } })).toBe(REPORT);
    expect(checkTrialFloor).toHaveBeenCalled();
    expect(planTrial).toHaveBeenCalledWith({ flavor: 'reprint', units: 2 });
    expect(publishProgram).toHaveBeenCalledWith(program);
    expect(startWorkflow).toHaveBeenCalledWith(salesOrderPipelineWorkflow, { workflowID: 'trial-T-1' });
    expect(startOrder).toHaveBeenCalledWith(ORDER);
    await floorTrial({ flavor: 'golden' });
    expect(planTrial).toHaveBeenLastCalledWith({ flavor: 'golden' });
  });

  it('parks its row in trials, holding the program, until the sales order reports', async () => {
    await floorTrial({ flavor: 'reprint' });
    expect(waitConfig(waits, KEY)).toEqual({
      role: ROLE.TRIALS,
      type: ESCALATION_TYPE.TRIAL,
      subtype: 'reprint',
      description: 'T-1 is a reprint trial of 2 units',
      metadata: { salesOrderId: 'T-1', trialId: 'T-1', flavor: 'reprint', crew: 'auto', seed: 7, unitCount: 2 },
      data: { program },
      signalKey: KEY,
      timeout: '45m',
    });
  });

  it('reports a bagged sales order as shipped, then clears the program', async () => {
    await floorTrial({ flavor: 'reprint' });
    expect(summarizeTrial).toHaveBeenCalledWith(program, true, '2026-12-10T12:00:00.000Z', undefined);
    expect(clearProgram).toHaveBeenCalledWith('T-1');
  });

  it('says why when the trial stopped waiting, was cancelled, or the bag came up short', async () => {
    for (const [answer, notes] of [
      [false, 'the trial stopped waiting after 45 minutes'],
      [null, 'the trial was cancelled'],
      [{ completed: false, site: 'site-1', notes: 'T-1 bagged 1 of 2 units' }, 'T-1 bagged 1 of 2 units'],
    ] as const) {
      scriptWaits(waits, { [KEY]: answer });
      await floorTrial({ flavor: 'reprint' });
      expect(summarizeTrial).toHaveBeenLastCalledWith(program, false, expect.any(String), notes);
    }
  });

  it('starts nothing on a site that plays no floor', async () => {
    checkTrialFloor.mockRejectedValue(new Error('trials run on the mock floor'));
    await expect(floorTrial({ flavor: 'golden' })).rejects.toThrow('trials run on the mock floor');
    expect(planTrial).not.toHaveBeenCalled();
    expect(startWorkflow).not.toHaveBeenCalled();
  });
});
