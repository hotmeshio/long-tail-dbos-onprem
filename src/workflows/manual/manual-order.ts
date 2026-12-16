import { DBOS } from '@dbos-inc/dbos-sdk';

import * as knowledgeActivities from '../../activities/knowledge';
import * as manualActivities from '../../activities/manual';
import { MANUAL_ROUTE, dataOf, lookupId, type Pinned } from '../../knowledge';
import { proxySteps, workflowId } from '../../lib/durable';
import { WORKFLOW } from '../../modules/constants';
import { MANUAL_STEP, NOT_PICKED_CODE, framePrintRunId, handPickKey } from '../../modules/manual-line';
import type { ManualOrderInput } from '../../types/manufacturing';
import type { HandPick } from '../twins/printer/hand-pick';
import { framePrintWorkflow, type FramePrint } from './frame-print';
import { firstSetState, isSetDone, isStation, nextSetState, type SetResolution, type SetState } from './set-states';
import { SET_LOOKUPS, postHarvest, postReview, postStation } from './set-waits';

const { printBagLabel, relayHandPick } = proxySteps(manualActivities);
const { pinLookups } = proxySteps(knowledgeActivities);

/** Waits one set may park before it stops: each print round, harvest, station visit and review. */
const MAX_WAITS = 60;

export interface ManualOrderResult {
  salesOrderId: string;
  /** Every frame passed quality inspecting and is in the bag. */
  bagged: boolean;
  units: string[];
  step: SetState['step'];
  reason?: string;
}

/** Print the frames the set needs, each in its own run, and wait for every one of them. */
async function printFrames(input: ManualOrderInput, state: SetState): Promise<SetResolution> {
  const runId = workflowId();
  const handles = [];
  for (const unitId of state.toPrint) {
    const frame = state.frames.find((each) => each.unitId === unitId)!;
    const { item } = input.frames.find((each) => each.unitId === unitId)!;
    handles.push(await DBOS.startWorkflow(framePrintWorkflow, { workflowID: framePrintRunId(runId, unitId, frame.attempt) })({
      unitId,
      escalationId: input.escalationId,
      salesOrderId: input.salesOrderId,
      item,
      profile: input.profile,
      line: input.line,
      attempt: frame.attempt,
      ...(frame.serialNumber ? { serialNumber: frame.serialNumber } : {}),
    }));
  }
  const prints: FramePrint[] = [];
  for (const handle of handles) prints.push(await handle.getResult());
  return { prints };
}

/** The first harvest prints the bag label by printing, then the harvester picks the set. */
async function harvest(key: string, input: ManualOrderInput, state: SetState, pinned: Pinned) {
  if (!state.bagged) {
    await printBagLabel({ salesOrderId: input.salesOrderId, unitCount: input.frames.length, line: input.line }, `${workflowId()}-bag-label`);
  }
  const answer = await postHarvest(key, input, state, pinned);
  await relayHarvest(state, answer);
  return answer;
}

/**
 * Tell each printer what the harvester said about it: its frame failed or
 * not, and whether it goes for repair. A harvest that never happened sends
 * every printer to servicing, since its frame may still be aboard.
 */
async function relayHarvest(state: SetState, answer: SetResolution | null | false): Promise<void> {
  const failed = new Set(answer ? answer.failed ?? [] : []);
  const repair = new Set(answer ? answer.repair ?? [] : []);
  for (const frame of state.printed) {
    const pick: HandPick = answer
      ? { failed: failed.has(frame.unitId), repair: repair.has(frame.serialNumber), reason: answer.repairReason ?? null }
      : { repair: true, reason: NOT_PICKED_CODE };
    await relayHandPick(handPickKey(frame.unitId, frame.attempt), { ...pick });
  }
}

function postWait(key: string, input: ManualOrderInput, state: SetState, pinned: Pinned): Promise<SetResolution | null | false> {
  if (state.step === MANUAL_STEP.PRINTING) return printFrames(input, state);
  if (state.step === MANUAL_STEP.HARVESTING) return harvest(key, input, state, pinned);
  if (isStation(state.step)) return postStation(key, input, state, state.step, pinned);
  return postReview(key, input, state, pinned);
}

/**
 * Make one sales order's frames on the manual line, as one set in one bag.
 * Each frame prints on the printer its sales order reserved. When every frame
 * is printed, the harvester picks them all into the bag; a failed frame prints
 * again while the bag waits by printing. The set then rides gluing, trimming
 * and quality inspecting as one, and any station can send it back. Its sales
 * order reports to the cloud as it does for the automated line.
 */
export async function manualOrder(input: ManualOrderInput): Promise<ManualOrderResult> {
  const { salesOrderId } = input;

  // 1. The editions of the route, checklists and reasons the set is worked against
  const pinned = await pinLookups(SET_LOOKUPS.map(lookupId));
  const route = dataOf(pinned, MANUAL_ROUTE);

  // 2. Print, harvest, glue, trim and inspect; a stopped set waits for a person
  let state = firstSetState(input.frames);
  for (let n = 1; n <= MAX_WAITS && !isSetDone(state); n++) {
    const resolution = await postWait(`${salesOrderId}-${n}-${state.step}`, input, state, pinned);
    state = nextSetState(state, resolution, route);
  }
  return {
    salesOrderId,
    bagged: isSetDone(state),
    units: input.frames.map((frame) => frame.unitId),
    step: state.step,
    ...(state.reason && !isSetDone(state) ? { reason: state.reason } : {}),
  };
}

export const manualOrderWorkflow = DBOS.registerWorkflow(manualOrder, { name: WORKFLOW.MANUAL_ORDER });
