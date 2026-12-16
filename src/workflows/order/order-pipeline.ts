import { DBOS } from '@dbos-inc/dbos-sdk';
import { conditional } from '@hotmeshio/long-tail-dbos';

import * as planActivities from '../../activities/order/plan';
import type { OrderPlan } from '../../activities/order/plan';
import * as knowledgeActivities from '../../activities/knowledge';
import type { LineRoute } from '../../floor/line-route';
import { LINE_LOOKUPS, REJECT_REASONS, ROUTE, dataOf, lookupId, refsOf, type Pinned } from '../../knowledge';
import { proxySteps } from '../../lib/durable';
import { ESCALATION_SUBTYPE, ESCALATION_TYPE, ORDER_STEP, ROLE, ROW_TYPE, WAIT_TIMEOUT, WORKFLOW, processJobId, type StationProcess } from '../../modules/constants';
import type { OrderPipelineInput } from '../../types/manufacturing';
import { prioritize } from '../demand';
import { firstOrderState, isAtStation, isFinal, needDescription, nextOrderState, type NeedResolution, type OrderState } from './order-states';

const { planOrder } = proxySteps(planActivities);
const { pinLookups } = proxySteps(knowledgeActivities);

/** The lookups a unit's rows read: the route it pins, and the reasons final inspection turns a unit back. */
const ORDER_LOOKUPS = LINE_LOOKUPS;

/** Waits one unit may park before it stops: every station, each print and reservation, packaging and reviews. */
const MAX_NEEDS = 60;
const REPRINT_PRIORITY = 2;
const FIRST_PRIORITY = 3;

export interface OrderPipelineResult {
  unitId: string;
  bagged: boolean;
  step: OrderState['step'];
  reason?: string;
}

/** The facets every wait of a unit carries, so a search by unit, order or sales order finds them all. */
const unitFacets = (input: OrderPipelineInput) => ({ unitId: input.unitId, orderId: input.item.orderId, salesOrderId: input.salesOrderId });

/**
 * Post the unit's need for its current step and wait for a machine to end it.
 * A print names the printer reserved for it; a station's need keeps every
 * report the station makes on the plate.
 */
function postNeed(key: string, input: OrderPipelineInput, state: OrderState, plan: OrderPlan, route: LineRoute) {
  const priority = state.attempt > 1 ? REPRINT_PRIORITY : FIRST_PRIORITY;
  const atStation = isAtStation(state.step, route);
  const facets = atStation
    ? { carrierId: state.carrierId, processJobId: processJobId(key), job: plan.stations[state.step as StationProcess] }
    : { ...plan.print, serialNumber: state.serialNumber, line: input.line };
  return conditional<NeedResolution>(key, {
    role: state.step,
    type: ROW_TYPE.NEED,
    subtype: state.step,
    description: needDescription(input.unitId, state.step),
    priority,
    metadata: { ...unitFacets(input), attempt: state.attempt, priority, ...facets },
    signalKey: key,
    withResolution: true,
    timeout: WAIT_TIMEOUT.OPERATOR,
    ...(atStation ? { accumulate: {} } : {}),
  });
}

/** Ask the prioritizing broker for one printer on the unit's line. */
function postReservation(key: string, input: OrderPipelineInput, state: OrderState) {
  return prioritize(key, {
    ownerId: input.unitId,
    salesOrderId: input.salesOrderId,
    printers: 1,
    profile: input.profile,
    line: input.line,
    reprint: Boolean(state.reprint),
  });
}

/**
 * Wait at final inspection. Scanning the unit, then its sales order's bag,
 * completes this slot; the packaging form rejects the unit back upstream.
 */
function postPackaging(key: string, input: OrderPipelineInput, state: OrderState, pinned: Pinned) {
  return conditional<NeedResolution>(key, {
    role: ROLE.PACKAGING,
    type: ESCALATION_TYPE.ROLLUP,
    subtype: ESCALATION_SUBTYPE.PACKAGING,
    description: `${input.unitId} needs packing into ${input.salesOrderId}`,
    metadata: { ...unitFacets(input), bagKey: input.salesOrderId, attempt: state.attempt, carrierId: state.carrierId },
    lookups: refsOf(pinned, ROUTE, REJECT_REASONS),
    signalKey: key,
    accumulate: { max: 1 },
    timeout: WAIT_TIMEOUT.PACKAGE,
  });
}

/** Ask a person where a stopped unit goes next; a packer's suggestion starts the form. */
function postReview(key: string, input: OrderPipelineInput, state: OrderState, pinned: Pinned) {
  return conditional<NeedResolution>(key, {
    role: ROLE.AUTOMATED_REVIEWING,
    type: ROW_TYPE.REVIEW,
    subtype: state.stoppedAt ?? ORDER_STEP.AUTOMATED_REVIEWING,
    description: `${input.unitId} needs automated reviewing: ${state.reason}`,
    priority: REPRINT_PRIORITY,
    metadata: { ...unitFacets(input), attempt: state.attempt, stoppedAt: state.stoppedAt, reason: state.reason, carrierId: state.carrierId },
    ...(state.suggested ? { envelope: { formDefaults: { next: state.suggested } } } : {}),
    lookups: refsOf(pinned, ROUTE),
    signalKey: key,
    withResolution: true,
    timeout: WAIT_TIMEOUT.OPERATOR,
  });
}

function postWait(key: string, input: OrderPipelineInput, state: OrderState, plan: OrderPlan, pinned: Pinned) {
  switch (state.step) {
    case ORDER_STEP.PRIORITIZING: return postReservation(key, input, state);
    case ORDER_STEP.PACKAGING: return postPackaging(key, input, state, pinned);
    case ORDER_STEP.AUTOMATED_REVIEWING: return postReview(key, input, state, pinned);
    default: return postNeed(key, input, state, plan, dataOf(pinned, ROUTE));
  }
}

/**
 * Make one physical unit of a sales order. The unit starts on the printer its
 * sales order reserved, posts one wait at a time, and ends when it is scanned
 * into the sales order's bag. Its sales order reports to the cloud.
 */
export async function orderPipeline(input: OrderPipelineInput): Promise<OrderPipelineResult> {
  const { unitId } = input;

  // 1. How this unit is printed and worked at each station, and the route it pins
  const plan = await planOrder({ escalationId: input.escalationId, item: input.item, profile: input.profile });
  const pinned = await pinLookups(ORDER_LOOKUPS.map(lookupId));
  const route = dataOf(pinned, ROUTE);

  // 2. Print, work each station on the route, pack; a reprint asks for a printer first
  let state = firstOrderState(input.serialNumber);
  for (let n = 1; n <= MAX_NEEDS && !isFinal(state.step); n++) {
    const resolution = await postWait(`${unitId}-${n}-${state.step}`, input, state, plan, pinned);
    state = nextOrderState(state, resolution, route);
  }
  return { unitId, bagged: isFinal(state.step), step: state.step, ...(state.reason ? { reason: state.reason } : {}) };
}

export const orderPipelineWorkflow = DBOS.registerWorkflow(orderPipeline, { name: WORKFLOW.ORDER_PIPELINE });
