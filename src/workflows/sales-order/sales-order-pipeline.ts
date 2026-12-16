import { DBOS } from '@dbos-inc/dbos-sdk';
import { conditional, type LTAccumulatorResult } from '@hotmeshio/long-tail-dbos';

import * as assetActivities from '../../activities/order/assets';
import * as planActivities from '../../activities/order/plan';
import { proxySteps, workflowId } from '../../lib/durable';
import {
  ESCALATION_SUBTYPE, ESCALATION_TYPE, ROLE, WAIT_TIMEOUT, WORKFLOW,
  collateKey, prioritizeKey, unitIdOf, unitWorkflowId, type OrderStatus,
} from '../../modules/constants';
import { LINE, lineOfSalesOrder, manualOrderRunId } from '../../modules/manual-line';
import type { ManufacturingOutcome, OrderPipelineInput, SalesOrderInput, StagedItem } from '../../types/manufacturing';
import { prioritize, type Reservation } from '../demand';
import { manualOrderWorkflow } from '../manual/manual-order';
import { orderPipelineWorkflow } from '../order/order-pipeline';
import { reportToCloud, reportToTrial } from './report';

const { planSalesOrder } = proxySteps(planActivities);
const { verifyAssets, cleanWorkDir } = proxySteps(assetActivities);

export interface SalesOrderPipelineResult {
  salesOrderId: string;
  status: OrderStatus;
  outcome: ManufacturingOutcome;
}

/** Every physical unit of the sales order, in item order: `T-8410-1`, `T-8410-2`, `T-8411-1`. */
export function unitsOf(items: StagedItem[]): Array<{ unitId: string; item: StagedItem }> {
  return items.flatMap((item) => Array.from({ length: item.quantity }, (_, i) => ({ unitId: unitIdOf(item.orderId, i + 1), item })));
}

/** The first item whose files on disk differ from the files it declares, as a note. */
async function checkAssets(escalationId: string, items: StagedItem[]): Promise<string | undefined> {
  for (const item of items) {
    const check = await verifyAssets(escalationId, item.assets);
    if (!check.verified) return `${item.orderId}: ${check.detail}`;
  }
  return undefined;
}

/** Start one unit run per reserved printer. Starting a run twice starts it once. */
async function startUnits(input: SalesOrderInput, reservation: Reservation, units: ReturnType<typeof unitsOf>): Promise<void> {
  const runId = workflowId();
  for (const [i, { unitId, item }] of units.entries()) {
    const unit: OrderPipelineInput = {
      unitId,
      escalationId: input.escalationId,
      salesOrderId: input.salesOrderId,
      item,
      profile: input.profile,
      line: reservation.line,
      serialNumber: reservation.printers[i],
    };
    await DBOS.startWorkflow(orderPipelineWorkflow, { workflowID: unitWorkflowId(runId, unitId) })(unit);
  }
}

/** Hold the sales order's bag open until every unit is scanned into it. */
function collate(input: SalesOrderInput, unitIds: string[]) {
  const { salesOrderId } = input;
  return conditional<LTAccumulatorResult>(collateKey(salesOrderId), {
    role: ROLE.COLLATING,
    type: ESCALATION_TYPE.ROLLUP,
    subtype: ESCALATION_SUBTYPE.COLLATING,
    description: `${salesOrderId} is collating ${unitIds.length} ${unitIds.length === 1 ? 'unit' : 'units'}`,
    metadata: { salesOrderId, bagKey: salesOrderId, unitCount: unitIds.length },
    data: { salesOrderId, units: unitIds },
    accumulate: { max: unitIds.length },
    timeout: WAIT_TIMEOUT.COLLATE,
  });
}

/**
 * Make the whole set by hand on the manual line, in one run, and say what
 * became of it the way the automated line does: the cloud cannot tell them apart.
 */
async function makeByHand(input: SalesOrderInput, reservation: Reservation, units: ReturnType<typeof unitsOf>, site: string): Promise<ManufacturingOutcome> {
  const { salesOrderId } = input;
  const frames = units.map(({ unitId, item }, i) => ({ unitId, item, serialNumber: reservation.printers[i] }));
  const handle = await DBOS.startWorkflow(manualOrderWorkflow, { workflowID: manualOrderRunId(workflowId()) })({
    escalationId: input.escalationId, salesOrderId, profile: input.profile, line: reservation.line, frames,
  });
  const set = await handle.getResult();
  if (!set.bagged) return { completed: false, site, salesOrderId, units: [], notes: `${salesOrderId} stopped at ${set.step}: ${set.reason ?? 'unfinished'}` };
  return { completed: true, site, salesOrderId, bagKey: salesOrderId, units: set.units };
}

/** Reserve the printers on the sales order's line, make every unit, and collect the accepted units into the bag. */
async function manufacture(input: SalesOrderInput, site: string): Promise<ManufacturingOutcome> {
  const { salesOrderId, escalationId } = input;
  const units = unitsOf(input.items);
  const unitIds = units.map((u) => u.unitId);

  // 1. The files on disk are the files every item declares
  const assetNote = await checkAssets(escalationId, input.items);
  if (assetNote) return { completed: false, site, salesOrderId, notes: assetNote };

  // 2. One printer per unit, all on the sales order's line: odd numbers automated, even manual
  const line = input.line ?? lineOfSalesOrder(salesOrderId);
  const reservation = await prioritize(prioritizeKey(salesOrderId), {
    ownerId: salesOrderId, salesOrderId, printers: units.length, profile: input.profile, line, reprint: false,
  });
  if (!reservation || reservation.printers.length < units.length) {
    return { completed: false, site, salesOrderId, notes: `${salesOrderId} was not given ${units.length} printers` };
  }

  // 3. The manual line makes the set by hand; on the automated line each unit runs on its own, from its printer to the bag
  if (line === LINE.MANUAL) return makeByHand(input, reservation, units, site);
  await startUnits(input, reservation, units);

  // 4. The bag closes when every unit is in it
  const bag = await collate(input, unitIds);
  const bagged = bag ? bag.$accumulated.map((item) => item.itemKey) : [];
  if (!bag || bagged.length < unitIds.length) {
    return { completed: false, site, salesOrderId, units: bagged, notes: `${salesOrderId} bagged ${bagged.length} of ${unitIds.length} units` };
  }
  return { completed: true, site, salesOrderId, bagKey: salesOrderId, units: bagged };
}

/**
 * Make one claimed cloud sales order on the site. The sales order reserves its
 * printers, starts one run per unit, and is the only thing that reports the
 * cloud's manufacturing row, once its bag is collated. A trial's sales order
 * reports to its trial instead.
 */
export async function salesOrderPipeline(input: SalesOrderInput): Promise<SalesOrderPipelineResult> {
  const { salesOrderId, escalationId } = input;

  // 1. The site's name and how it reports
  const plan = await planSalesOrder();

  // 2. Reserve, make and bag every unit
  const outcome = await manufacture(input, plan.site);

  // 3. Report the outcome to the cloud, or to the trial that started it
  const status = input.trial ? await reportToTrial(salesOrderId, plan, outcome) : await reportToCloud(input, plan, outcome);

  // 4. Release the disk
  await cleanWorkDir(escalationId);
  return { salesOrderId, status, outcome };
}

export const salesOrderPipelineWorkflow = DBOS.registerWorkflow(salesOrderPipeline, { name: WORKFLOW.SALES_ORDER_PIPELINE });
