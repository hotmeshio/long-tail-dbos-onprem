import { DBOS } from '@dbos-inc/dbos-sdk';
import { conditional } from '@hotmeshio/long-tail-dbos';

import * as assetActivities from '../../activities/order/assets';
import * as planActivities from '../../activities/order/plan';
import * as plateActivities from '../../activities/escalations/plates';
import type { OrderPlan } from '../../activities/order/plan';
import { proxySteps } from '../../lib/durable';
import { ORDER_STEP, ROLE, ROW_TYPE, WAIT_TIMEOUT, WORKFLOW, type OrderStatus } from '../../modules/constants';
import type { MakeGlassesInput, ProductionOutcome } from '../../types/production';
import { firstOrderState, isAtStation, isFinal, nextOrderState, type NeedResolution, type OrderState, type StageResult } from './order-states';
import { packOrder } from './pack';
import { reportToCloud } from './report';

const { planOrder } = proxySteps(planActivities);
const { verifyAssets, cleanWorkDir } = proxySteps(assetActivities);
const { callPlate } = proxySteps(plateActivities);

/** Needs one order may post before it stops: every station, each print attempt, and reviews. */
const MAX_NEEDS = 40;
const REPRINT_PRIORITY = 2;
const FIRST_PRIORITY = 3;

export interface MakeGlassesResult {
  orderId: string;
  status: OrderStatus;
  outcome: ProductionOutcome;
}

const DESCRIPTION: Record<string, string> = {
  [ORDER_STEP.PRINTING]: 'A frame to print.',
  [ORDER_STEP.EDGING]: 'A plate whose lenses need edging.',
  [ORDER_STEP.MOUNTING]: 'A plate whose lenses need mounting.',
  [ORDER_STEP.INSPECTING]: 'A plate ready for final inspection.',
};

/**
 * Post the order's need for its current step and wait for a machine to end it.
 * A station's need keeps every report the station makes on the plate.
 */
function postNeed(key: string, orderId: string, state: OrderState, plan: OrderPlan) {
  const priority = state.attempt > 1 ? REPRINT_PRIORITY : FIRST_PRIORITY;
  const atStation = isAtStation(state.step);
  const facets = atStation
    ? { plateSerial: state.plateSerial, jobFiles: plan.jobFiles }
    : { ...plan.print };
  return conditional<NeedResolution>(key, {
    role: state.step,
    type: ROW_TYPE.NEED,
    subtype: state.step,
    description: DESCRIPTION[state.step],
    priority,
    metadata: { orderId, attempt: state.attempt, priority, ...facets },
    signalKey: key,
    withResolution: true,
    timeout: WAIT_TIMEOUT.OPERATOR,
    ...(atStation ? { accumulate: {} } : {}),
  });
}

/** Ask a person where a stopped order goes next. */
function postReview(key: string, orderId: string, state: OrderState) {
  return conditional<NeedResolution>(key, {
    role: ROLE.REVIEWING,
    type: ROW_TYPE.REVIEW,
    subtype: state.stoppedAt ?? ORDER_STEP.REVIEWING,
    description: `Order ${orderId} stopped at ${state.stoppedAt}: ${state.reason}.`,
    priority: REPRINT_PRIORITY,
    metadata: { orderId, attempt: state.attempt, stoppedAt: state.stoppedAt, reason: state.reason, plateSerial: state.plateSerial },
    signalKey: key,
    withResolution: true,
    timeout: WAIT_TIMEOUT.OPERATOR,
  });
}

/**
 * Post one need at a time until the order reaches the pack bench or is
 * scrapped. A review that sends the order to a station calls its plate there.
 */
async function runFloor(orderId: string, plan: OrderPlan): Promise<OrderState> {
  let state = firstOrderState();
  for (let n = 1; n <= MAX_NEEDS && !isFinal(state.step); n++) {
    const key = `${orderId}-${n}-${state.step}`;
    const resolution = state.step === ORDER_STEP.REVIEWING
      ? await postReview(key, orderId, state)
      : await postNeed(key, orderId, state, plan);
    const reviewed = state.step === ORDER_STEP.REVIEWING;
    state = nextOrderState(state, resolution);
    if (reviewed && isAtStation(state.step) && state.plateSerial) await callPlate(`${key}-call`, state.step, state.plateSerial, orderId);
  }
  return state;
}

async function build(orderId: string, plan: OrderPlan): Promise<StageResult> {
  const state = await runFloor(orderId, plan);
  if (state.step !== ORDER_STEP.PACK) return { done: false, notes: state.reason ?? `order ${orderId} stopped at ${state.step}` };
  return packOrder(orderId, plan.pack);
}

/**
 * Make one claimed cloud order on the site. The order posts what it needs,
 * one step at a time, and the machines that serve each need resolve it.
 */
export async function makeGlasses(input: MakeGlassesInput): Promise<MakeGlassesResult> {
  const { escalationId, orderId } = input;

  // 1. Where and how this order is made
  const plan = await planOrder(input);

  // 2. The files on disk are the files the order declares
  const check = await verifyAssets(escalationId, input.assets);

  // 3. Print, edge, mount, inspect, pack
  const built: StageResult = check.verified ? await build(orderId, plan) : { done: false, notes: check.detail };

  // 4. Report the outcome to the cloud
  const outcome: ProductionOutcome = built.done
    ? { completed: true, site: plan.site, binKey: plan.pack.binKey, destination: plan.pack.destination }
    : { completed: false, site: plan.site, ...(built.notes ? { notes: built.notes } : {}) };
  const status = await reportToCloud(input, plan, outcome);

  // 5. Release the disk
  await cleanWorkDir(escalationId);
  return { orderId, status, outcome };
}

export const makeGlassesWorkflow = DBOS.registerWorkflow(makeGlasses, { name: WORKFLOW.MAKE_GLASSES });
