import { DBOS } from '@dbos-inc/dbos-sdk';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import { FLAVORS } from '../../../../src/trials';
import { floorTrialWorkflow } from '../../../../src/workflows/trial/floor-trial';
import { floorTrialSuite } from '../../../../src/workflows/trial/floor-trial-suite';

vi.mock('@dbos-inc/dbos-sdk', () => ({ DBOS: { registerWorkflow: vi.fn((fn: unknown) => fn), startWorkflow: vi.fn() } }));
vi.mock('../../../../src/lib/durable', () => ({ workflowId: vi.fn(() => 'suite-1') }));
vi.mock('../../../../src/workflows/trial/floor-trial', () => ({ floorTrialWorkflow: vi.fn() }));

const startWorkflow = DBOS.startWorkflow as unknown as Mock;
const started: Array<{ flavor: string; at: number }> = [];
let clock = 0;

const report = (flavor: string, verdict = 'shipped') => ({
  trialId: `T-${flavor}`, flavor, seed: 1, verdict, minutes: 3, totals: { units: 2, bagged: 2, prints: 2, stops: 0, rejects: 0 }, units: [], open: [],
});

function trials(verdicts: Record<string, string> = {}) {
  startWorkflow.mockImplementation(() => async (input: { flavor: string }) => {
    started.push({ flavor: input.flavor, at: clock++ });
    return { getResult: async () => report(input.flavor, verdicts[input.flavor]) };
  });
}

beforeEach(() => {
  startWorkflow.mockReset();
  started.length = 0;
  trials();
});

describe('floorTrialSuite', () => {
  it('runs each flavor as its own trial with the shared settings on top, and reports them side by side', async () => {
    const result = await floorTrialSuite({ data: { flavors: ['reprint', 'custom'], printerRate: 50, packagingRate: 25 } });
    expect(startWorkflow.mock.calls).toEqual([[floorTrialWorkflow, { workflowID: 'suite-1-reprint' }], [floorTrialWorkflow, { workflowID: 'suite-1-custom' }]]);
    expect(result.verdict).toBe('shipped');
    expect(result.trials.map((trial) => trial.flavor)).toEqual(['reprint', 'custom']);
    expect(result.trials[0]).not.toHaveProperty('units');
  });

  it('passes the shared settings to every trial', async () => {
    const inputs: unknown[] = [];
    startWorkflow.mockImplementation(() => async (input: unknown) => { inputs.push(input); return { getResult: async () => report('custom') }; });
    await floorTrialSuite({ flavors: ['custom'], printerRate: 50, packagingRate: 25 });
    expect(inputs).toEqual([{ flavor: 'custom', printerRate: 50, packagingRate: 25 }]);
  });

  it('runs every flavor when none is named', async () => {
    await floorTrialSuite({});
    expect(started.map((trial) => trial.flavor)).toEqual(FLAVORS.map((flavor) => flavor.name));
  });

  it('reads stuck when any trial is stuck', async () => {
    trials({ chaos: 'stuck' });
    expect((await floorTrialSuite({ flavors: ['golden', 'chaos'] })).verdict).toBe('stuck');
  });
});
