import { Machines } from '@hotmeshio/long-tail';

import * as cellActivities from '../activities/cell';
import type { FinishingPlan, StationPlan } from '../activities/plan';
import { proxySteps } from '../lib/durable';
import { askOperator, handOff, type Hop, type Route } from './handoff';
import type { StageResult } from './print';

const { DECISION } = Machines;
const { leastBusy } = proxySteps(cellActivities);

const GLUE = { index: 0, process: 'glue' } as const;
const TRIM = { index: 1, process: 'trim' } as const;

export const finishKey = (orderId: string) => `${orderId}-finish`;

/** The station of a process with the least work in hand; the first one declared when none reports. */
async function stationFor(plan: FinishingPlan, process: string, declared: StationPlan[]): Promise<StationPlan> {
  const chosen = await leastBusy(plan, process);
  if (chosen) return chosen;
  if (!declared[0]) throw new Error(`finishing has no ${process} station`);
  return declared[0];
}

/**
 * Finish the printed frame on its plate: a gluer bonds the hinges, then a
 * trimmer trims the supports. The frame arrives on the conveyor, so the gluer
 * takes it by its plate: the escalation names the plate as the unit's carrier,
 * and the gluer's scan of the plate claims it. A hop that stops goes to the
 * line operator: run it again, or scrap.
 */
export async function finishFrame(orderId: string, plateId: string | null, plan: FinishingPlan): Promise<StageResult> {
  const route: Route = { fleet: plan, routeKey: finishKey(orderId), orderId, carrierId: plateId, facets: plateId ? { plateId } : {} };
  const gluer = await stationFor(plan, GLUE.process, plan.gluers);
  const trimmer = await stationFor(plan, TRIM.process, plan.trimmers);
  const hops: Hop[] = [
    { index: GLUE.index, from: null, to: gluer, description: `Bond the hinges on order ${orderId}'s frame${plateId ? ` on plate ${plateId}` : ''}` },
    { index: TRIM.index, from: gluer, to: trimmer, description: `Trim the supports on order ${orderId}'s frame` },
  ];

  let senderAttempt = 1;
  for (const hop of hops) {
    for (let attempt = 1; ; attempt++) {
      const outcome = await handOff(route, hop, attempt, senderAttempt);
      if (outcome.received) {
        senderAttempt = attempt;
        break;
      }
      const { decision, note } = await askOperator(route, hop, attempt, senderAttempt, outcome);
      if (decision === DECISION.RETRY) continue;
      return { done: false, notes: note || outcome.detail || `order ${orderId} stopped at ${hop.to?.machineId}` };
    }
  }
  return { done: true, plateId };
}
