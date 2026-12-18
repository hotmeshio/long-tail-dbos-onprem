import type { BrokerContext, BrokerPass } from '@hotmeshio/long-tail';

import { SET_ROLES } from '../../config/scan-schemes';
import { log } from '../../lib/logger';
import { ESCALATION_STATUS, LOG_EVENTS, ROLE } from '../../modules/constants';
import { FRAME_VERDICT, HARVEST_PHASE, MANUAL_STEP, PRINTER_VERDICT, SET_OUTCOME, type ManualStep } from '../../modules/manual-line';
import { AREA, FRAME_FAIL_REASON, MANUAL_FAULT, SEND_BACK, strikes, type TrialProgram } from '../../trials';
import { envelopeOf, rowsOf, type BrokerRow } from '../rows';
import { crewTrials, isRipe, openRows, text, type CrewTrials } from './trials';

/** The manual line's queues and the trial queue the manual crew reads and writes. */
export const MANUAL_CREW_ROLES = [...SET_ROLES, ROLE.PRINT_HARVESTING, ROLE.TRIALS];

const CREW_NOTE = 'trial crew';
const PAGE = 50;
const STATIONS: readonly string[] = [ROLE.GLUING, ROLE.HAND_TRIMMING, ROLE.QUALITY_INSPECTING];

type Lt = BrokerContext['lt'];
interface Lookup { key: string; data?: { items?: Array<{ id: string }> } }

/** Which visit to the queue this is for the set: 1 the first time. */
async function visitOf(lt: Lt, role: string, salesOrderId: string): Promise<number> {
  return rowsOf(await lt.escalations.searchByFacets({ role, facets: { salesOrderId }, limit: 20 })).length;
}

/** Every item of the checklist the row pinned, ticked. */
async function allChecked(lt: Lt, id: string): Promise<Record<string, boolean>> {
  const result = await lt.escalations.getLookups({ id });
  const lookups = (result.data as { lookups?: Lookup[] } | undefined)?.lookups ?? [];
  const items = lookups.find((lookup) => lookup.key.startsWith('checks-'))?.data?.items ?? [];
  return Object.fromEntries(items.map((item) => [item.id, true]));
}

/** Which harvest of the set this is: 1 the first time. */
async function harvestOf(lt: Lt, salesOrderId: string): Promise<number> {
  return rowsOf(await lt.escalations.searchByFacets({ role: ROLE.BATCH_HARVESTING, facets: { salesOrderId, phase: HARVEST_PHASE.START }, limit: 20 })).length;
}

/** A frame's verdict: good and bagged, or turned down when the trial programs it on the set's first harvest. Every printer keeps printing. */
function frameVerdict(program: TrialProgram, unitId: string, harvest: number) {
  const failed = strikes(program, AREA.MANUAL, { unitId, attempt: harvest, process: ROLE.PRINT_HARVESTING }) === MANUAL_FAULT.FRAME_FAILED;
  return failed
    ? { frame: FRAME_VERDICT.BAD, failReason: FRAME_FAIL_REASON, printer: PRINTER_VERDICT.KEEP, note: CREW_NOTE }
    : { frame: FRAME_VERDICT.GOOD, printer: PRINTER_VERDICT.KEEP, note: CREW_NOTE };
}

/** Answer each frame the walk holds, then close the walk. Returns how many rows the crew answered. */
async function walkHarvest(lt: Lt, walk: BrokerRow, program: TrialProgram, salesOrderId: string): Promise<number> {
  const harvest = await harvestOf(lt, salesOrderId);
  const frames = rowsOf(await lt.escalations.searchByFacets({
    role: ROLE.PRINT_HARVESTING, status: ESCALATION_STATUS.PENDING, facets: { salesOrderId }, limit: PAGE,
  }));
  let answered = 0;
  for (const frame of frames) {
    const unitId = text(frame.metadata?.unitId) ?? '';
    if (await resolveAs(lt, ROLE.PRINT_HARVESTING, frame, frameVerdict(program, unitId, harvest), program, salesOrderId)) answered += 1;
  }
  if (await resolveAs(lt, ROLE.BATCH_HARVESTING, walk, { note: CREW_NOTE }, program, salesOrderId)) answered += 1;
  return answered;
}

/** A harvest's walk, which the crew answers frame by frame rather than as a set row. */
const isWalk = (row: BrokerRow) => row.role === ROLE.BATCH_HARVESTING && Number(row.metadata?.phase) === HARVEST_PHASE.WALK;

/** Walks the crew started: held by the crew, so they are not among the open rows. */
async function walksOf(lt: Lt, trials: CrewTrials, now: number): Promise<Array<{ walk: BrokerRow; program: TrialProgram; salesOrderId: string }>> {
  const walks = rowsOf(await lt.escalations.searchByFacets({
    role: ROLE.BATCH_HARVESTING, status: ESCALATION_STATUS.PENDING, facets: { phase: HARVEST_PHASE.WALK }, limit: PAGE,
  }));
  return walks.flatMap((walk) => {
    const salesOrderId = text(walk.metadata?.salesOrderId);
    const program = salesOrderId ? trials.bySalesOrder.get(salesOrderId) : undefined;
    return salesOrderId && program && isRipe(walk, program, now) ? [{ walk, program, salesOrderId }] : [];
  });
}

/** Every add-on check the row embeds, ticked. */
function addOnsChecked(row: BrokerRow): Record<string, boolean> {
  const items = envelopeOf(row).addonChecks;
  return Array.isArray(items) ? Object.fromEntries(items.map((item: { id: string }) => [item.id, true])) : {};
}

/** A station works the set; a programmed fault sends it back from quality inspecting on its first visit. */
async function workStation(lt: Lt, role: string, row: BrokerRow, program: TrialProgram, salesOrderId: string) {
  if (role === ROLE.QUALITY_INSPECTING) {
    const visit = await visitOf(lt, role, salesOrderId);
    const struck = strikes(program, AREA.MANUAL, { unitId: salesOrderId, attempt: visit, process: role });
    if (struck === MANUAL_FAULT.SENT_BACK) return { outcome: SET_OUTCOME.PROBLEM, reason: SEND_BACK.REASON, sendBackTo: SEND_BACK.TO, note: CREW_NOTE };
  }
  const addonChecks = addOnsChecked(row);
  return { outcome: SET_OUTCOME.DONE, checks: await allChecked(lt, row.id), ...(Object.keys(addonChecks).length ? { addonChecks } : {}), note: CREW_NOTE };
}

/** A stopped set goes back to the station it stopped at, or prints the frames suggested again. */
function reviewSet(row: BrokerRow) {
  const stoppedAt = text(row.metadata?.stoppedAt);
  const next: ManualStep = stoppedAt && STATIONS.includes(stoppedAt) ? stoppedAt as ManualStep : MANUAL_STEP.PRINTING;
  return { next, note: CREW_NOTE };
}

function answerFor(lt: Lt, role: string, row: BrokerRow, program: TrialProgram, salesOrderId: string) {
  if (role === ROLE.BATCH_HARVESTING) return { note: CREW_NOTE };
  if (role === ROLE.MANUAL_REVIEWING) return reviewSet(row);
  return workStation(lt, role, row, program, salesOrderId);
}

/** Resolve one row as the crew, logging what it did. False when the row would not take the answer. */
async function resolveAs(lt: Lt, role: string, row: BrokerRow, answer: Record<string, unknown>, program: TrialProgram, salesOrderId: string): Promise<boolean> {
  const result = await lt.escalations.resolve({ id: row.id, resolverPayload: answer });
  if (result.status >= 400) {
    log(LOG_EVENTS.CREW_FAILED, { crew: 'manual', role, salesOrderId, error: result.error ?? result.status });
    return false;
  }
  log(LOG_EVENTS.CREW_ACTED, { crew: 'manual', trialId: program.trialId, role, salesOrderId, answer });
  return true;
}

/**
 * Stand in for the manual line's people on a trial's set. Each row that has
 * waited the crew's time is answered for the whole set, as the person at that
 * queue would: the harvester starts the harvest and walks it frame by frame,
 * each station works the set, and the reviewer sends a stopped set on. Faults
 * strike as the trial programs them.
 */
export function workSets(settings: { now?: () => number } = {}) {
  const now = settings.now ?? Date.now;
  return async ({ lt, signal }: BrokerContext): Promise<BrokerPass> => {
    const trials = await crewTrials(lt);
    if (!trials.bySalesOrder.size) return { counts: { trials: 0 } };
    let worked = 0;
    for (const { walk, program, salesOrderId } of await walksOf(lt, trials, now())) {
      if (signal.aborted) return { counts: { trials: trials.bySalesOrder.size, worked } };
      worked += await walkHarvest(lt, walk, program, salesOrderId);
    }
    for (const role of SET_ROLES) {
      for (const row of await openRows(lt, role)) {
        if (signal.aborted) return { counts: { trials: trials.bySalesOrder.size, worked } };
        const salesOrderId = text(row.metadata?.salesOrderId);
        const program = salesOrderId ? trials.bySalesOrder.get(salesOrderId) : undefined;
        if (!salesOrderId || !program || !isRipe(row, program, now()) || isWalk(row)) continue;
        if (await resolveAs(lt, role, row, await answerFor(lt, role, row, program, salesOrderId), program, salesOrderId)) worked += 1;
      }
    }
    return { counts: { trials: trials.bySalesOrder.size, worked } };
  };
}
