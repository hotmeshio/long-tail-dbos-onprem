import { conditional, type LTAccumulatorResult } from '@hotmeshio/long-tail-dbos';

import type { PackPlan } from '../../activities/order/plan';
import { ESCALATION_SUBTYPE, ESCALATION_TYPE, ROLE, packageKey } from '../../modules/constants';
import type { StageResult } from './order-states';
import { openBin } from './rollup-bin';

/**
 * Box the order and wait for a packer to scan it into its destination's bin.
 * The bin is its own workflow, one per fill, shared by every order packed
 * while it is open.
 */
export async function packOrder(orderId: string, plan: PackPlan): Promise<StageResult> {
  const { binKey } = plan;

  // 1. The destination's bin is open
  const fill = await openBin(plan);

  // 2. The boxed order waits for its scan into the bin
  const packed = await conditional<LTAccumulatorResult>(packageKey(orderId), {
    role: ROLE.PACKAGING,
    type: ESCALATION_TYPE.ROLLUP,
    subtype: ESCALATION_SUBTYPE.PACKAGING,
    description: 'A boxed pair of glasses, waiting to be scanned into a bin.',
    metadata: { orderId, binKey, binFill: fill },
    accumulate: { max: 1 },
    timeout: plan.packageTimeout,
  });
  if (!packed) return { done: false, notes: `order ${orderId} was not scanned into ${binKey}` };
  return { done: true };
}
