import { conditional } from '@hotmeshio/long-tail-dbos';

import { BATCH_HARVEST_WALK_FORM } from '../../config/forms/harvest-forms';
import {
  ADDONS, MANUAL_LOOKUPS, MANUAL_ROUTE, addOnChecks, checksAt, dataOf, reasonsAt, refsOf, type Lookup, type OrderAddOns, type Pinned,
} from '../../knowledge';
import { ESCALATION_SUBTYPE, ESCALATION_TYPE, ROLE, ROW_TYPE, WAIT_TIMEOUT } from '../../modules/constants';
import { BAG, HARVEST_PHASE, MANUAL_STEP, WALK_MINUTES, type ManualStation } from '../../modules/manual-line';
import type { ManualOrderInput } from '../../types/manufacturing';
import type { Frame, SetResolution, SetState } from './set-states';

/** The lookups a set pins when it starts: the manual line's and the add-on catalog. */
export const SET_LOOKUPS: Lookup[] = [...MANUAL_LOOKUPS, ADDONS];

const FIRST_PRIORITY = 3;
const AGAIN_PRIORITY = 2;

/** The facets every row of a set carries: a search by sales order or bag finds them all, and the line tells the lines apart. */
const setFacets = (input: ManualOrderInput) => ({
  salesOrderId: input.salesOrderId, bagKey: input.salesOrderId, line: input.line, unitCount: input.frames.length,
});

/** The set's frames as a form's choices. */
const frameChoices = (frames: Frame[]) => frames.map(({ unitId, attempt }) => ({ value: unitId, label: attempt > 1 ? `${unitId} (print ${attempt})` : unitId }));

const frameCount = (count: number) => `${count} ${count === 1 ? 'frame' : 'frames'}`;

/** A harvest row's facets: its phase, the bag it fills, and the frames and printers it walks. */
function harvestFacets(input: ManualOrderInput, state: SetState, phase: number) {
  return {
    ...setFacets(input),
    phase,
    bag: state.bagged ? BAG.EXISTING : BAG.NEW,
    frameCount: state.printed.length,
    frames: state.printed.map((frame) => frame.unitId),
    printers: state.printed.map((frame) => frame.serialNumber),
  };
}

/**
 * The harvest's start, parked once every frame of the set is printed. The
 * person who submits it walks the set: the run claims each frame for them.
 * The first harvest starts a bag from its label; a reprint's harvest adds to
 * the bag that waits by printing.
 */
export function postHarvestStart(key: string, input: ManualOrderInput, state: SetState) {
  const count = state.printed.length;
  return conditional<Record<string, unknown>>(key, {
    role: ROLE.BATCH_HARVESTING,
    type: ESCALATION_TYPE.ROLLUP,
    subtype: ESCALATION_SUBTYPE.BAG,
    description: state.bagged
      ? `${input.salesOrderId} needs harvesting: ${frameCount(count)}, add to the bag by printing`
      : `${input.salesOrderId} needs harvesting: ${frameCount(count)} into a new bag`,
    priority: state.bagged ? AGAIN_PRIORITY : FIRST_PRIORITY,
    metadata: harvestFacets(input, state, HARVEST_PHASE.START),
    envelope: { formDefaults: { frameCount: count } },
    signalKey: key,
    withResolution: true,
    timeout: WAIT_TIMEOUT.OPERATOR,
  });
}

/** Who walks the harvest, and the start they submitted. */
export interface Walker { userId: string | null; startId?: string }

/**
 * The walk: the frames claimed for the walker, each bagged in place or opened
 * for its verdict. Its first park is born claimed by the walker under the
 * start they submitted, so the dashboard opens it for them; a walk closed
 * early parks again for the same walker.
 */
export function postHarvestWalk(key: string, input: ManualOrderInput, state: SetState, walker: Walker) {
  return conditional<Record<string, unknown>>(key, {
    role: ROLE.BATCH_HARVESTING,
    type: ESCALATION_TYPE.ROLLUP,
    subtype: ESCALATION_SUBTYPE.BAG,
    description: `${input.salesOrderId}: harvest ${frameCount(state.printed.length)} ${state.bagged ? 'into the bag by printing' : 'into a new bag'}`,
    priority: AGAIN_PRIORITY,
    metadata: harvestFacets(input, state, HARVEST_PHASE.WALK),
    formSchema: BATCH_HARVEST_WALK_FORM,
    ...(walker.userId ? { assignee: walker.userId, durationMinutes: WALK_MINUTES } : {}),
    ...(walker.startId ? { parentId: walker.startId } : {}),
    signalKey: key,
    timeout: WAIT_TIMEOUT.OPERATOR,
  });
}

/** Each order of the set once, with its frame count and the add-ons its frames carry. */
function ordersOf(input: ManualOrderInput): OrderAddOns[] {
  const orders = new Map<string, OrderAddOns>();
  for (const { item } of input.frames) {
    const order = orders.get(item.orderId) ?? { orderId: item.orderId, frames: 0, addons: item.addons ?? [] };
    order.frames += 1;
    orders.set(item.orderId, order);
  }
  return [...orders.values()];
}

/**
 * Wait for a station to work the whole set: done, or sent back. Its form is
 * the station role's. The row carries the station's lists as refs, and embeds
 * the add-on checks its own orders need, labelled from the catalog the set pinned.
 */
export function postStation(key: string, input: ManualOrderInput, state: SetState, station: ManualStation, pinned: Pinned) {
  const again = state.frames.some((frame) => frame.attempt > 1);
  const addonChecks = addOnChecks(ordersOf(input), dataOf(pinned, ADDONS).items, station);
  return conditional<SetResolution>(key, {
    role: station,
    type: ROW_TYPE.NEED,
    subtype: ESCALATION_SUBTYPE.BAG,
    description: `${input.salesOrderId} needs ${station}: ${input.frames.length} ${input.frames.length === 1 ? 'frame' : 'frames'}`,
    priority: again ? AGAIN_PRIORITY : FIRST_PRIORITY,
    metadata: setFacets(input),
    envelope: { frames: frameChoices(state.frames), ...(addonChecks.length ? { addonChecks } : {}) },
    lookups: refsOf(pinned, checksAt(station), reasonsAt(station), MANUAL_ROUTE, ...(addonChecks.length ? [ADDONS] : [])),
    signalKey: key,
    withResolution: true,
    timeout: WAIT_TIMEOUT.OPERATOR,
  });
}

/** Ask a person where a stopped set goes next; the step and frames suggested start the form. */
export function postReview(key: string, input: ManualOrderInput, state: SetState, pinned: Pinned) {
  const formDefaults = {
    ...(state.suggested ? { next: state.suggested } : {}),
    ...(state.suggested === MANUAL_STEP.PRINTING && state.suggestedFrames?.length ? { frames: state.suggestedFrames } : {}),
  };
  return conditional<SetResolution>(key, {
    role: ROLE.MANUAL_REVIEWING,
    type: ROW_TYPE.REVIEW,
    subtype: state.stoppedAt ?? MANUAL_STEP.REVIEWING,
    description: `${input.salesOrderId} needs manual reviewing: ${state.reason}`,
    priority: AGAIN_PRIORITY,
    metadata: { ...setFacets(input), stoppedAt: state.stoppedAt, reason: state.reason },
    envelope: { frames: frameChoices(state.frames), formDefaults },
    lookups: refsOf(pinned, MANUAL_ROUTE),
    signalKey: key,
    withResolution: true,
    timeout: WAIT_TIMEOUT.OPERATOR,
  });
}
