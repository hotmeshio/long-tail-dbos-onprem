import { DBOS } from '@dbos-inc/dbos-sdk';

import { workflowId } from '../../lib/durable';
import { FLAVORS, VERDICT, type TrialInput, type TrialReport, type Verdict } from '../../trials';
import { WORKFLOW } from '../../modules/constants';
import { floorTrialWorkflow } from './floor-trial';

/** Several flavors with the same settings on top: `{ flavors: ['reprint', 'custom'], printerRate: 50 }`. */
export interface TrialSuiteInput extends Omit<TrialInput, 'flavor'> {
  /** The flavors to run, one after another; every flavor when empty. */
  flavors?: string[];
}

export interface TrialSuiteResult {
  verdict: Verdict;
  trials: Array<Pick<TrialReport, 'trialId' | 'flavor' | 'seed' | 'verdict' | 'minutes' | 'totals' | 'open' | 'notes'>>;
}

const brief = ({ trialId, flavor, seed, verdict, minutes, totals, open, notes }: TrialReport) => ({ trialId, flavor, seed, verdict, minutes, totals, open, ...(notes ? { notes } : {}) });

/**
 * Run each flavor as its own trial, one after another, and report them side
 * by side. One at a time, each trial has the printers to itself. Shipped only
 * when every trial shipped.
 */
export async function floorTrialSuite(input: TrialSuiteInput | { data: TrialSuiteInput }): Promise<TrialSuiteResult> {
  const asked = 'data' in input ? input.data : input;
  const { flavors, ...settings } = asked;
  const names = flavors?.length ? flavors : FLAVORS.map((flavor) => flavor.name);
  const runId = workflowId();
  const reports: TrialReport[] = [];
  for (const flavor of names) {
    const trial = await DBOS.startWorkflow(floorTrialWorkflow, { workflowID: `${runId}-${flavor}` })({ ...settings, flavor });
    reports.push(await trial.getResult());
  }
  const shipped = reports.every((report) => report.verdict === VERDICT.SHIPPED);
  return { verdict: shipped ? VERDICT.SHIPPED : VERDICT.STUCK, trials: reports.map(brief) };
}

export const floorTrialSuiteWorkflow = DBOS.registerWorkflow(floorTrialSuite, { name: WORKFLOW.FLOOR_TRIAL_SUITE });
