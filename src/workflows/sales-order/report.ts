import { conditional } from '@hotmeshio/long-tail-dbos';

import * as cloudActivities from '../../activities/cloud/report-outcome';
import type { SalesOrderPlan } from '../../activities/order/plan';
import * as trialActivities from '../../activities/trials/report-trial';
import { STEP_ONCE, proxySteps, sleepSeconds } from '../../lib/durable';
import { ESCALATION_TYPE, ORDER_STATUS, REPORT_STATE, ROLE, reportClosedKey, type OrderStatus } from '../../modules/constants';
import type { ManufacturingOutcome, SalesOrderInput } from '../../types/manufacturing';

const { reportOutcome } = proxySteps(cloudActivities, STEP_ONCE);
const { reportTrial } = proxySteps(trialActivities);

/** How many times a trial's sales order looks for its trial's row before it stops: the trial stopped waiting. */
const TRIAL_REPORT_TRIES = 10;

/** Tell the trial that started the sales order on its row. A trial that stopped waiting closes the report. */
export async function reportToTrial(salesOrderId: string, plan: SalesOrderPlan, outcome: ManufacturingOutcome): Promise<OrderStatus> {
  let wait = plan.report.baseSeconds;
  for (let tries = 1; tries <= TRIAL_REPORT_TRIES; tries++) {
    if (await reportTrial(salesOrderId, outcome)) return ORDER_STATUS.TRIAL;
    await sleepSeconds(wait);
    wait = Math.min(wait * 2, plan.report.capSeconds);
  }
  return ORDER_STATUS.CLOSED;
}

/** Tell the cloud, for as long as it takes to reach it. A cloud that stopped waiting goes to a shift lead. */
export async function reportToCloud(
  input: Pick<SalesOrderInput, 'escalationId' | 'salesOrderId' | 'signalKey'>, plan: SalesOrderPlan, outcome: ManufacturingOutcome,
): Promise<OrderStatus> {
  const { escalationId, salesOrderId, signalKey } = input;
  let wait = plan.report.baseSeconds;
  for (;;) {
    const result = await reportOutcome(escalationId, signalKey, outcome);
    if (result.state === REPORT_STATE.RESOLVED) return ORDER_STATUS.REPORTED;
    if (result.state !== REPORT_STATE.UNREACHABLE) {
      await conditional('report-closed', {
        role: ROLE.SHIFT_LEAD,
        type: ESCALATION_TYPE.REPORT_CLOSED,
        description: `${salesOrderId} needs a shift lead: the cloud did not take its outcome (${result.detail ?? result.state})`,
        signalKey: reportClosedKey(escalationId),
        metadata: { salesOrderId },
        data: { salesOrderId, outcome, state: result.state, detail: result.detail },
      });
      return ORDER_STATUS.CLOSED;
    }
    await sleepSeconds(wait);
    wait = Math.min(wait * 2, plan.report.capSeconds);
  }
}
