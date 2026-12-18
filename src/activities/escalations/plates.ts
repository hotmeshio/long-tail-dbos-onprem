import { Machines, createClient, type LTClient } from '@hotmeshio/long-tail';

import { workflowBotId } from '../../config/workflow-bot';
import { loadedLots } from '../materials/glue';
import { ACK_RESULT, DEPARTURE, EXECUTION_STATUS, MESSAGE, PROCESS_OUTCOME } from '../../fleets/spec/protocol';
import { ESCALATION_STATUS, ORDER_STEP, OUTCOME, ROLE, STATION_CLAIM_MINUTES } from '../../modules/constants';
import type { StationMessage } from '../../floor/plate-request';
import { loadConfig } from '../../modules/config';
import { findNeed, needHasNote, noteNeedAs, releaseNeedAs, resolveNeedAs } from './needs';
import { bypassJob, processJob, rejectJob, type Need, type Station } from './plate-jobs';

export { bypassJob, processJob, rejectJob } from './plate-jobs';

type Result = { status: number; data?: unknown; error?: string };

export type { StationMessage } from '../../floor/plate-request';


/** How long a report waits for the one before it to be kept: checks, and the pause between them. */
const PREVIOUS_CHECKS = 10;
const PREVIOUS_CHECK_MS = 200;

let client: LTClient | undefined;

async function siteClient(): Promise<LTClient> {
  return client ??= createClient({ auth: { userId: await workflowBotId() } });
}

async function stationOf(message: StationMessage): Promise<Station> {
  const { lineId, machineId } = message;
  const siteId = message.siteId || loadConfig().siteId;
  const listed = await Machines.listMachines({ site: siteId, ...(lineId ? { fleet: lineId } : { q: machineId }), limit: Machines.MAX_MACHINE_PAGE });
  const machine = listed.machines.find((row) => row.machineId === machineId);
  if (!machine) throw new Error(`machine ${machineId} is not on ${siteId}${lineId ? `/${lineId}` : ''}`);
  const recipes = (machine.definition?.recipes ?? {}) as Record<string, string[]>;
  const [recipeId = '', versions = []] = Object.entries(recipes)[0] ?? [];
  return {
    machineId,
    process: machine.process,
    serialNumber: machine.address ?? machineId,
    fleetAccount: Machines.controllerName(siteId, machine.fleetId),
    recipe: { id: recipeId, version: versions[versions.length - 1] ?? '1' },
    rejectArea: (machine.definition?.attributes as Record<string, unknown> | undefined)?.rejectArea === true,
  };
}

const carrierOf = (event: Record<string, unknown>) => String(event.carrier_id ?? event.carrierId ?? '');

/** The report's name; empty for a message a person sends. */
const nameOf = (event: Record<string, unknown>) => (typeof event.message_name === 'string' ? event.message_name : '');

const noteKey = (station: Station, name: string) => `${station.machineId}:${name}`;

/** Keep one station message on the need it belongs to, under the station and the message's name. */
function note(station: Station, needId: string, name: string, payload: Record<string, unknown>): Promise<boolean> {
  return noteNeedAs(station.fleetAccount, needId, noteKey(station, name), { machineId: station.machineId, ...payload });
}

/** The note each kept report follows on the need: the job, then the end, then the exit. */
const AFTER: Record<string, string> = {
  [MESSAGE.PROCESS_JOB_CREATE_ACK]: MESSAGE.PROCESS_JOB_CREATE,
  [MESSAGE.PROCESS_START]: MESSAGE.PROCESS_JOB_CREATE,
  [MESSAGE.PROCESS_END]: MESSAGE.PROCESS_JOB_CREATE,
  [MESSAGE.PRODUCT_EXIT]: MESSAGE.PROCESS_END,
};

/**
 * Reports reach the site moments apart and are kept in parallel. Each waits a
 * moment for the report before it to be kept, so the need reads in the order
 * the station spoke, and the end is kept before the exit closes the need.
 * True when the report before it is kept, or it follows none.
 */
async function awaitPrevious(station: Station, needId: string, name: string, checks = PREVIOUS_CHECKS): Promise<boolean> {
  const previous = AFTER[name];
  if (!previous) return true;
  for (let check = 0; check < checks; check++) {
    if (await needHasNote(needId, noteKey(station, previous))) return true;
    if (check < checks - 1) await new Promise((resolve) => setTimeout(resolve, PREVIOUS_CHECK_MS));
  }
  return false;
}

/** A station's end, with the glue in its bays then: the batches the insole was glued from. Any other report as it came. */
async function withGlue(station: Station, name: string, event: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (name !== MESSAGE.PROCESS_END) return event;
  const lots = await loadedLots(station.machineId);
  return lots.length ? { ...event, glue_lots: lots } : event;
}

/** Keep a report on the need after the report before it. */
async function noteInOrder(station: Station, needId: string, name: string, event: Record<string, unknown>): Promise<boolean> {
  await awaitPrevious(station, needId, name);
  return note(station, needId, name, event);
}

/** The queues a carrier's unit can wait in while the carrier is on the line. */
const CARRIER_QUEUES = [ROLE.MOUNTING, ROLE.EDGING, ROLE.INSPECTING, ROLE.AUTOMATED_REVIEWING, ROLE.PACKAGING];

/** The order riding a carrier, from whichever need it waits in. A facet search reads one queue at a time. */
async function orderOn(lt: LTClient, carrierId: string): Promise<{ orderId?: string; workOrderId?: string } | undefined> {
  for (const role of CARRIER_QUEUES) {
    const found: Result = await lt.escalations.searchByFacets({ role, status: ESCALATION_STATUS.PENDING, facets: { carrierId }, limit: 1 });
    const rows = (Array.isArray(found.data) ? found.data : (found.data as { escalations?: Need[] } | undefined)?.escalations) as Need[] | undefined;
    const meta = rows?.[0]?.metadata;
    if (meta) return { orderId: meta.orderId, workOrderId: meta.job?.workOrderId };
  }
  return undefined;
}

/**
 * The order whose plate this was, when a reviewer chose to print the unit
 * again: the plate on the line is scrap. Undefined for any other plate.
 */
async function scrappedOrder(lt: LTClient, carrierId: string): Promise<{ orderId?: string; workOrderId?: string } | undefined> {
  const found: Result = await lt.escalations.searchByFacets({ role: ROLE.AUTOMATED_REVIEWING, status: ESCALATION_STATUS.RESOLVED, facets: { carrierId }, limit: 5 });
  const rows = (Array.isArray(found.data) ? found.data : (found.data as { escalations?: unknown[] } | undefined)?.escalations) as
    Array<Need & { resolver_payload?: { next?: string } | null }> | undefined;
  const reprinted = rows?.find((row) => row.resolver_payload?.next === ORDER_STEP.PRINTING);
  return reprinted ? { orderId: reprinted.metadata?.orderId, workOrderId: reprinted.metadata?.job?.workOrderId } : undefined;
}

/** Whether the station is stopped for a person in station servicing. */
async function inService(lt: LTClient, station: Station): Promise<boolean> {
  const found: Result = await lt.escalations.searchByFacets({
    role: ROLE.STATION_SERVICING, status: ESCALATION_STATUS.PENDING, facets: { serialNumber: station.serialNumber }, limit: 1,
  });
  const rows = Array.isArray(found.data) ? found.data : (found.data as { escalations?: unknown[] } | undefined)?.escalations;
  return Boolean(rows?.length);
}

/** What a carrier's arrival comes to: the job to send, when there is one, or why the plate is held. */
interface Admission {
  accepted: boolean;
  needId?: string;
  held?: boolean;
  reason?: string;
  job?: Record<string, unknown>;
}

/**
 * A carrier arrived at a station. The station claims the carrier's need on its
 * own queue and is sent the job; a claim the station already holds is claimed
 * again, so the same scan comes to the same job. A carrier with no need there
 * is sent a BYPASS job, or left unanswered when the caller will ask again. A
 * scrapped plate, whose unit a reviewer sent to print again, is sent a REJECT
 * job at a station with a reject area and a BYPASS job elsewhere, so the next
 * station decides again (CR-15). A carrier no order knows, and any carrier at a
 * station in station servicing, is sent nothing: the station holds the plate
 * until a person sees to it.
 */
async function admission(lt: LTClient, message: StationMessage, bypass: boolean): Promise<Admission> {
  const station = await stationOf(message);
  if (await inService(lt, station)) return { accepted: false, held: true, reason: `${station.machineId} is in station servicing` };
  const carrierId = carrierOf(message.event);
  const claimed: Result = await lt.escalations.claimByMetadata({
    key: 'carrierId',
    value: carrierId,
    restrictRoles: [station.process],
    assignee: station.fleetAccount,
    durationMinutes: STATION_CLAIM_MINUTES,
    metadata: { serialNumber: station.serialNumber },
  });
  const data = claimed.data as { escalation?: Need } & Need | undefined;
  const need = claimed.status < 400 ? data?.escalation ?? data : undefined;
  if (!need?.id && !bypass) return { accepted: false };
  const order = need?.id ? undefined : await orderOn(lt, carrierId);
  const scrapped = need?.id || order ? undefined : await scrappedOrder(lt, carrierId);
  if (!need?.id && !order && !scrapped) return { accepted: false, held: true, reason: `${carrierId} rides with no order` };
  const scanId = String(message.event.message_id ?? message.ref ?? carrierId);
  const body = need?.id
    ? processJob(station, carrierId, need)
    : scrapped && station.rejectArea ? rejectJob(station, carrierId, scanId, scrapped) : bypassJob(station, carrierId, scanId, order ?? scrapped);
  const job = body as unknown as Record<string, unknown>;
  if (!need?.id) return { accepted: false, job };
  await note(station, need.id, MESSAGE.PRODUCT_ENTRY_SCAN, message.event);
  await note(station, need.id, MESSAGE.PROCESS_JOB_CREATE, job);
  return { accepted: true, needId: need.id, job };
}

/** A carrier's arrival on a parked scan: the job is added to the scan's row as its answer, and a held plate closes the row. */
export async function admitPlate(message: StationMessage, bypass = true): Promise<{ accepted: boolean; needId?: string; held?: boolean }> {
  const lt = await siteClient();
  const { job, reason, ...admitted } = await admission(lt, message, bypass);
  if (message.rowId && admitted.held) await lt.escalations.resolve({ id: message.rowId, resolverPayload: { held: true, reason } });
  if (message.rowId && job) {
    const answered: Result = await lt.escalations.accumulate({ id: message.rowId, ...Machines.answerItem(job, MESSAGE.PROCESS_JOB_CREATE) });
    if (answered.status >= 400) throw new Error(`answer station ${message.machineId}: ${answered.error ?? answered.status}`);
  }
  return admitted;
}

/**
 * A carrier's arrival answered in place: the job for the need the station
 * claims. Null when the plate is held or its need is not there yet; the scan
 * then parks, and its workflow waits for the need as it always has.
 */
export async function answerPlate(message: StationMessage): Promise<{ job: Record<string, unknown> } | { park: string }> {
  const { job, held, reason } = await admission(await siteClient(), message, false);
  if (job) return { job };
  return { park: held ? reason ?? 'the plate is held' : 'the carrier has no need at this station yet' };
}

/** The need a report belongs to: by its job id, else by its carrier. */
async function needOf(station: Station, event: Record<string, unknown>): Promise<string | null> {
  const jobId = typeof event.process_job_id === 'string' ? event.process_job_id : '';
  if (jobId) {
    const byJob = await findNeed(station.process, { processJobId: jobId });
    if (byJob) return byJob;
  }
  const carrierId = carrierOf(event);
  return carrierId ? findNeed(station.process, { carrierId }) : null;
}

/**
 * What a station's report does to its need. A pass from a person, or the
 * carrier's exit down the line, resolves it as done; a fail, a fault or a
 * refused job resolves it as failed; a pass the station reports waits for the exit;
 * anything else gives the need back to its queue.
 */
async function settle(station: Station, needId: string, event: Record<string, unknown>): Promise<string> {
  const name = nameOf(event);
  const failed = async (code: string) => {
    await resolveNeedAs(station.fleetAccount, needId, { outcome: OUTCOME.FAILED, code, serialNumber: station.serialNumber });
    return OUTCOME.FAILED;
  };
  const done = async () => {
    await resolveNeedAs(station.fleetAccount, needId, { outcome: OUTCOME.DONE, carrierId: carrierOf(event), serialNumber: station.serialNumber });
    return OUTCOME.DONE;
  };
  if (event.outcome === PROCESS_OUTCOME.FAIL) return failed(String(event.fail_reason_code ?? 'station-fail'));
  if (event.execution_status === EXECUTION_STATUS.FAILED) return failed('station-fault');
  if (name === MESSAGE.PROCESS_JOB_CREATE_ACK && event.result === ACK_RESULT.REJECTED) return failed(String(event.reason_code ?? 'job-refused'));
  if (event.outcome === PROCESS_OUTCOME.PASS) return name ? 'noted' : done();
  if (name === MESSAGE.PRODUCT_EXIT && event.departure_reason === DEPARTURE.NORMAL_TRANSFER) return done();
  await releaseNeedAs(station.fleetAccount, needId);
  return 'released';
}

/**
 * A station reported the end of its work on a carrier, the carrier's exit, or
 * a job it refused. The report is kept on the carrier's need, then settles it.
 */
export async function closePlate(message: StationMessage): Promise<{ needId: string | null; outcome: string }> {
  const lt = await siteClient();
  const station = await stationOf(message);
  const { event } = message;
  const needId = await needOf(station, event);
  const name = nameOf(event);
  if (needId && name) await noteInOrder(station, needId, name, await withGlue(station, name, event));
  const outcome = needId ? await settle(station, needId, event) : 'none';
  if (message.rowId) await lt.escalations.resolve({ id: message.rowId, resolverPayload: { needId, outcome } });
  return { needId, outcome };
}

/**
 * A station's closing report taken in place. False when the report before it
 * is not kept yet; the report then parks, and its workflow waits for it.
 */
export async function closePlateInPlace(message: StationMessage): Promise<boolean> {
  const station = await stationOf(message);
  const { event } = message;
  const needId = await needOf(station, event);
  const name = nameOf(event);
  if (needId && name && !await awaitPrevious(station, needId, name, 1)) return false;
  if (needId && name) await note(station, needId, name, await withGlue(station, name, event));
  if (needId) await settle(station, needId, event);
  return true;
}

/** A station reported progress on a carrier it holds: the report is kept on the carrier's need. */
export async function notePlate(message: StationMessage): Promise<{ needId: string | null; noted: boolean }> {
  const lt = await siteClient();
  const station = await stationOf(message);
  const needId = await needOf(station, message.event);
  const noted = needId ? await noteInOrder(station, needId, nameOf(message.event) || 'report', message.event) : false;
  if (message.rowId) await lt.escalations.resolve({ id: message.rowId, resolverPayload: { needId, noted } });
  return { needId, noted };
}
