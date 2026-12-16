import type { BrokerContext, BrokerPass } from '@hotmeshio/long-tail';

import { SET_ROLES } from '../../config/scan-schemes';
import { log } from '../../lib/logger';
import { LOG_EVENTS, ROLE } from '../../modules/constants';
import { MANUAL_STEP, SET_OUTCOME, type ManualStep } from '../../modules/manual-line';
import { AREA, FRAME_FAIL_REASON, MANUAL_FAULT, SEND_BACK, strikes, type TrialProgram } from '../../trials';
import { envelopeOf, rowsOf, type BrokerRow } from '../rows';
import { crewTrials, isRipe, openRows, text } from './trials';

/** The manual line's queues and the trial queue the manual crew reads and writes. */
export const MANUAL_CREW_ROLES = [...SET_ROLES, ROLE.TRIALS];

const CREW_NOTE = 'trial crew';
const STATIONS: readonly string[] = [ROLE.GLUING, ROLE.TRIMMING, ROLE.QUALITY_INSPECTING];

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

/** The harvester checks and picks the set; a programmed fault fails its frames on their first harvest. */
async function harvestSet(lt: Lt, row: BrokerRow, program: TrialProgram, salesOrderId: string) {
  const visit = await visitOf(lt, ROLE.HARVESTING, salesOrderId);
  const frames = Array.isArray(row.metadata?.frames) ? (row.metadata!.frames as string[]) : [];
  const failed = frames.filter((unitId) => strikes(program, AREA.MANUAL, { unitId, attempt: visit, process: ROLE.HARVESTING }) === MANUAL_FAULT.FRAME_FAILED);
  return { checks: await allChecked(lt, row.id), failed, ...(failed.length ? { failReason: FRAME_FAIL_REASON } : {}), repair: [], note: CREW_NOTE };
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
  if (role === ROLE.HARVESTING) return harvestSet(lt, row, program, salesOrderId);
  if (role === ROLE.MANUAL_REVIEWING) return reviewSet(row);
  return workStation(lt, role, row, program, salesOrderId);
}

/**
 * Stand in for the manual line's people on a trial's set. Each row that has
 * waited the crew's time is answered for the whole set, as the person at that
 * queue would: the harvester picks it, each station works it, and the reviewer
 * sends a stopped set on. Faults strike as the trial programs them.
 */
export function workSets(settings: { now?: () => number } = {}) {
  const now = settings.now ?? Date.now;
  return async ({ lt, signal }: BrokerContext): Promise<BrokerPass> => {
    const trials = await crewTrials(lt);
    if (!trials.bySalesOrder.size) return { counts: { trials: 0 } };
    let worked = 0;
    for (const role of SET_ROLES) {
      for (const row of await openRows(lt, role)) {
        if (signal.aborted) return { counts: { trials: trials.bySalesOrder.size, worked } };
        const salesOrderId = text(row.metadata?.salesOrderId);
        const program = salesOrderId ? trials.bySalesOrder.get(salesOrderId) : undefined;
        if (!salesOrderId || !program || !isRipe(row, program, now())) continue;
        const answer = await answerFor(lt, role, row, program, salesOrderId);
        const result = await lt.escalations.resolve({ id: row.id, resolverPayload: answer });
        if (result.status >= 400) {
          log(LOG_EVENTS.CREW_FAILED, { crew: 'manual', role, salesOrderId, error: result.error ?? result.status });
          continue;
        }
        log(LOG_EVENTS.CREW_ACTED, { crew: 'manual', trialId: program.trialId, role, salesOrderId, answer });
        worked += 1;
      }
    }
    return { counts: { trials: trials.bySalesOrder.size, worked } };
  };
}
