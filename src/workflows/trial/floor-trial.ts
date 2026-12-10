import { DBOS } from '@dbos-inc/dbos-sdk';
import { conditional } from '@hotmeshio/long-tail-dbos';

import { stamp } from '../../activities/escalations/needs';
import * as planActivities from '../../activities/trials/plan-trial';
import * as programActivities from '../../activities/trials/program';
import * as summaryActivities from '../../activities/trials/summarize-trial';
import { proxySteps } from '../../lib/durable';
import { ESCALATION_TYPE, ROLE, WORKFLOW, trialKey } from '../../modules/constants';
import { flavorOf, type TrialInput, type TrialReport } from '../../trials';
import type { ManufacturingOutcome } from '../../types/manufacturing';
import { salesOrderPipelineWorkflow } from '../sales-order/sales-order-pipeline';

const { planTrial, stageTrialOrder } = proxySteps(planActivities);
const { checkTrialFloor, publishProgram, clearProgram } = proxySteps(programActivities);
const { summarizeTrial } = proxySteps(summaryActivities);
const steps = proxySteps({ stamp });

/**
 * Run one sales order on the mock floor as a trial. The trial picks its
 * faults, retains them for the mock machines, and starts the sales order the
 * way intake starts a cloud order. It then plays the cloud: the sales order
 * reports its outcome to the trial's row. The trial ends with each unit's way
 * through the floor.
 */
export async function floorTrial(input: TrialInput | { data: TrialInput }): Promise<TrialReport> {
  const asked = 'data' in input ? input.data : input;

  // 1. The floor plays the machines; the trial settles its program
  await checkTrialFloor();
  const startedAt = await steps.stamp();
  const plan = await planTrial(asked);
  const { program } = plan;
  const { salesOrderId } = program;

  // 2. The sales order's files, and the program on the machines
  const order = await stageTrialOrder(plan);
  await publishProgram(program);

  // 3. The sales order runs as a cloud order does
  await DBOS.startWorkflow(salesOrderPipelineWorkflow, { workflowID: order.escalationId })(order);

  // 4. The trial's row holds the program until the sales order reports
  const outcome = await conditional<ManufacturingOutcome>(trialKey(salesOrderId), {
    role: ROLE.TRIALS,
    type: ESCALATION_TYPE.TRIAL,
    subtype: program.flavor,
    description: `${salesOrderId} is a ${flavorOf(program.flavor).label.toLowerCase()} trial of ${program.units.length} ${program.units.length === 1 ? 'unit' : 'units'}`,
    metadata: { salesOrderId, trialId: program.trialId, flavor: program.flavor, crew: program.crew, seed: program.seed, unitCount: program.units.length },
    data: { program },
    signalKey: trialKey(salesOrderId),
    timeout: `${plan.deadlineMinutes}m`,
  });

  // 5. Each unit's way through the floor; the machines forget the program
  const shipped = Boolean(outcome && outcome.completed);
  const notes = outcome ? outcome.notes : outcome === false ? `the trial stopped waiting after ${plan.deadlineMinutes} minutes` : 'the trial was cancelled';
  const report = await summarizeTrial(program, shipped, startedAt, notes);
  await clearProgram(salesOrderId);
  return report;
}

export const floorTrialWorkflow = DBOS.registerWorkflow(floorTrial, { name: WORKFLOW.FLOOR_TRIAL });
