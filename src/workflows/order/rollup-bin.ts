import { DBOS } from '@dbos-inc/dbos-sdk';
import { conditional, type LTAccumulatorResult } from '@hotmeshio/long-tail-dbos';

import * as binActivities from '../../activities/escalations/bin';
import { proxySteps } from '../../lib/durable';
import { ESCALATION_SUBTYPE, ESCALATION_TYPE, ROLE, SHIP_VIA, TRIGGER, WORKFLOW, binWaitKey, binWorkflowId, type ShipVia } from '../../modules/constants';

const { binGeneration, waitingPackages } = proxySteps(binActivities);

/** Where a bin goes and when it closes. */
export interface BinPlan {
  binKey: string;
  destination: string;
  max: number;
  timeout: string;
}

export interface BinInput extends BinPlan {
  /** The fill this run holds; its package rows carry the same `binFill`. */
  fill: string;
}

type PackageV1 = { weight?: number };
type ShipNow = { shipVia: ShipVia; note?: string };

export interface BinResult {
  binKey: string;
  shipped: boolean;
  trigger?: string;
  shipVia?: ShipVia;
  orders?: string[];
}

/** Open the destination's current fill and name it. Opening an open fill joins it. */
export async function openBin(plan: BinPlan): Promise<string> {
  const { binKey, destination, max, timeout } = plan;
  const fill = binWorkflowId(binKey, await binGeneration(binKey));
  await DBOS.startWorkflow(rollupBinWorkflow, { workflowID: fill })({ binKey, fill, destination, max, timeout });
  return fill;
}

/**
 * One open bin: a row that takes each boxed order scanned into it and closes
 * when it is full, at the carrier pickup, or when a shift lead ships it early.
 * Boxed orders still waiting when it closes get the next fill.
 */
export async function rollupBin(input: BinInput): Promise<BinResult> {
  const { binKey, fill, destination, max, timeout } = input;
  const bin = await conditional<LTAccumulatorResult<PackageV1, ShipNow>>(binWaitKey(binKey), {
    role: ROLE.BIN,
    type: ESCALATION_TYPE.ROLLUP,
    subtype: ESCALATION_SUBTYPE.BIN,
    description: `Boxed orders for ${destination}. Ships at ${max} packages or at the carrier pickup.`,
    metadata: { binKey, binFill: fill, destination },
    accumulate: { max },
    timeout,
  });
  if (await waitingPackages(binKey) > 0) await openBin(input);
  if (!bin) return { binKey, shipped: false };
  return {
    binKey,
    shipped: true,
    trigger: bin.$trigger,
    shipVia: bin.$trigger === TRIGGER.RESOLVE ? bin.shipVia ?? SHIP_VIA.COURIER : SHIP_VIA.PICKUP,
    orders: bin.$accumulated.map((item) => item.itemKey),
  };
}

export const rollupBinWorkflow = DBOS.registerWorkflow(rollupBin, { name: WORKFLOW.ROLLUP_BIN });
