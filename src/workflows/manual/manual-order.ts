import { DBOS } from '@dbos-inc/dbos-sdk';

import * as knowledgeActivities from '../../activities/knowledge';
import * as manualActivities from '../../activities/manual';
import { MANUAL_ROUTE, dataOf, lookupId, type Pinned } from '../../knowledge';
import { proxySteps, workflowId } from '../../lib/durable';
import { WORKFLOW } from '../../modules/constants';
import { MANUAL_STEP, framePrintRunId } from '../../modules/manual-line';
import type { ManualOrderInput } from '../../types/manufacturing';
import { framePrintWorkflow, type FramePrint } from './frame-print';
import { firstSetState, isSetDone, isStation, nextSetState, type SetResolution, type SetState } from './set-states';
import { SET_LOOKUPS, postHarvestStart, postHarvestWalk, postReview, postStation, type Walker } from './set-waits';

const { claimFrames, printBagLabel, readHarvest, withdrawFrames } = proxySteps(manualActivities);
const { pinLookups } = proxySteps(knowledgeActivities);

/** Waits one set may park before it stops: each print round, harvest, station visit and review. */
const MAX_WAITS = 60;
/** Walks one harvest may take before the set stops: a walk closed with frames unanswered parks again. */
const MAX_WALKS = 10;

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

/** A harvest that ended without its walk: its open frames are withdrawn, so their printers go to servicing. */
async function endHarvest(salesOrderId: string, ended: null | false): Promise<null | false> {
  await withdrawFrames({ salesOrderId });
  return ended;
}

/**
 * Harvest the set in one walk. A person starts it; the first harvest prints
 * the bag label, and every frame is claimed for them. The walk parks until
 * every frame is answered: the frames turned down print again, and each
 * printer acts on its own verdict from its frame's row.
 */
async function harvest(key: string, input: ManualOrderInput, state: SetState): Promise<SetResolution | null | false> {
  const { salesOrderId } = input;
  const prints = state.printed.map(({ unitId, attempt }) => ({ unitId, attempt }));

  // 1. A person starts the harvest
  const started = await postHarvestStart(key, input, state);
  if (!started) return endHarvest(salesOrderId, started);
  const walker: Walker = { userId: started.$resolution.resolvedBy, startId: started.$resolution.escalationId };

  // 2. The first harvest prints the bag label, and every frame is claimed for the walker
  if (!state.bagged) {
    await printBagLabel({ salesOrderId, unitCount: input.frames.length, line: input.line }, `${workflowId()}-bag-label`);
  }
  if (walker.userId) await claimFrames({ salesOrderId, prints, walker: walker.userId });

  // 3. The walk, until every frame is answered
  for (let walk = 1; walk <= MAX_WALKS; walk++) {
    const closed = await postHarvestWalk(`${key}-walk-${walk}`, input, state, walk === 1 ? walker : { userId: walker.userId });
    if (!closed) return endHarvest(salesOrderId, closed);
    const read = await readHarvest({ salesOrderId, prints });
    if (!read.pending.length) return { failed: read.failed, failReasons: read.reasons };
    if (walker.userId) await claimFrames({ salesOrderId, prints, walker: walker.userId });
  }
  return endHarvest(salesOrderId, false);
}

function postWait(key: string, input: ManualOrderInput, state: SetState, pinned: Pinned): Promise<SetResolution | null | false> {
  if (state.step === MANUAL_STEP.PRINTING) return printFrames(input, state);
  if (state.step === MANUAL_STEP.HARVESTING) return harvest(key, input, state);
  if (isStation(state.step)) return postStation(key, input, state, state.step, pinned);
  return postReview(key, input, state, pinned);
}

/**
 * Make one sales order's frames on the manual line, as one set in one bag.
 * Each frame prints on the printer its sales order reserved. When every frame
 * is printed, one person walks the harvest, frame by frame, into the bag; the
 * frames turned down print again while the bag waits by printing. The set
 * then rides gluing, trimming and quality inspecting as one, and any station
 * can send it back. Its sales order reports to the cloud as it does for the
 * automated line.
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
