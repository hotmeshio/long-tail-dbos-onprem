import { Machines, createClient, type LTClient } from '@hotmeshio/long-tail';

import { workflowBotId } from '../../config/workflow-bot';
import { DEPARTURE_REASON, FLEET, NO_OPEN_NEED, OUTCOME, STATION_CLAIM_MINUTES, STATION_MESSAGE, STATION_STATUS } from '../../modules/constants';
import type { StationMessage } from '../../floor/plate-request';
import { loadConfig } from '../../modules/config';
import { findNeed, needHasNote, noteNeedAs, releaseNeedOf, resolveNeedAs } from './needs';

type Result = { status: number; data?: unknown; error?: string };

export type { StationMessage } from '../../floor/plate-request';

interface Station {
  machineId: string;
  process: string;
  serialNumber: string;
  fleetAccount: string;
}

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
  const listed = await Machines.listMachines({ site: siteId, fleet: lineId, limit: Machines.MAX_MACHINE_PAGE });
  const machine = listed.machines.find((row) => row.machineId === machineId);
  if (!machine) throw new Error(`machine ${machineId} is not in fleet ${siteId}/${lineId}`);
  const serialNumber = machine.address ?? machineId;
  return { machineId, process: machine.process, serialNumber, fleetAccount: Machines.controllerName(siteId, lineId) };
}

const plateOf = (event: Record<string, unknown>) => String(event.carrier_id ?? event.plateSerial ?? '');

/** The report's name; empty for a message a person sends. */
const nameOf = (event: Record<string, unknown>) => (typeof event.message_name === 'string' ? event.message_name : '');

const noteKey = (station: Station, name: string) => `${station.machineId}:${name}`;

/** Keep one station message on the need it belongs to, under the station and the message's name. */
function note(station: Station, needId: string, name: string, payload: Record<string, unknown>): Promise<boolean> {
  return noteNeedAs(station.fleetAccount, needId, noteKey(station, name), { machineId: station.machineId, ...payload });
}

/** The report each report follows on the wire. */
const AFTER: Record<string, string> = {
  [STATION_MESSAGE.JOB_CREATE_ACK]: STATION_MESSAGE.JOB_CREATE,
  [STATION_MESSAGE.PROCESS_START]: STATION_MESSAGE.JOB_CREATE_ACK,
  [STATION_MESSAGE.PROCESS_END]: STATION_MESSAGE.PROCESS_START,
  [STATION_MESSAGE.PRODUCT_EXIT]: STATION_MESSAGE.PROCESS_END,
};

/**
 * Reports reach the site moments apart and are kept in parallel. Each waits a
 * moment for the report before it to be kept, so the need reads in the order
 * the station spoke, and the end is kept before the exit closes the need.
 */
async function awaitPrevious(station: Station, needId: string, name: string): Promise<void> {
  const previous = AFTER[name];
  if (!previous) return;
  for (let check = 0; check < PREVIOUS_CHECKS; check++) {
    if (await needHasNote(needId, noteKey(station, previous))) return;
    await new Promise((resolve) => setTimeout(resolve, PREVIOUS_CHECK_MS));
  }
}

/** Keep a report on the need after the report before it. */
async function noteInOrder(station: Station, needId: string, name: string, event: Record<string, unknown>): Promise<boolean> {
  await awaitPrevious(station, needId, name);
  return note(station, needId, name, event);
}

/**
 * A plate arrived at a station. The station claims the plate's need on its
 * own queue and is told the job. A plate with no need there is refused, or
 * left unanswered when the caller will ask again.
 */
export async function admitPlate(message: StationMessage, refuse = true): Promise<{ accepted: boolean; needId?: string }> {
  const lt = await siteClient();
  const station = await stationOf(message);
  const plateSerial = plateOf(message.event);
  const claimed: Result = await lt.escalations.claimByMetadata({
    key: 'plateSerial',
    value: plateSerial,
    restrictRoles: [station.process],
    assignee: station.fleetAccount,
    durationMinutes: STATION_CLAIM_MINUTES,
    metadata: { serialNumber: station.serialNumber },
  });
  const data = claimed.data as { escalation?: Need } & Need | undefined;
  const need = claimed.status < 400 ? data?.escalation ?? data : undefined;
  if (!need?.id && !refuse) return { accepted: false };
  const answer = need?.id
    ? {
      status: STATION_STATUS.ACCEPTED,
      carrier_id: plateSerial,
      process_job_id: `${need.metadata?.orderId}-${station.process}`,
      process_type: station.process,
      orderId: need.metadata?.orderId,
      files: need.metadata?.jobFiles ?? [],
    }
    : { status: STATION_STATUS.REJECTED, carrier_id: plateSerial, reason: NO_OPEN_NEED };
  if (need?.id) {
    await note(station, need.id, STATION_MESSAGE.ENTRY_SCAN, message.event);
    await note(station, need.id, STATION_MESSAGE.JOB_CREATE, answer);
  }
  if (!message.rowId) return need?.id ? { accepted: true, needId: need.id } : { accepted: false };
  const answered: Result = await lt.escalations.accumulate({ id: message.rowId, ...Machines.answerItem(answer, STATION_MESSAGE.JOB_CREATE) });
  if (answered.status >= 400) throw new Error(`answer station ${station.serialNumber}: ${answered.error ?? answered.status}`);
  return need?.id ? { accepted: true, needId: need.id } : { accepted: false };
}

/**
 * Call a plate to the station of one process. The command is one escalation
 * per key on the station's queue; the station takes the plate at its entry
 * and scans it. Null when the floor has no station for the process.
 */
export async function callPlate(key: string, process: string, plateSerial: string, orderId: string): Promise<{ machineId: string | null }> {
  const lt = await siteClient();
  const listed = await Machines.listMachines({ site: loadConfig().siteId, fleet: FLEET.STATIONS, process, limit: Machines.MAX_MACHINE_PAGE });
  const machine = listed.machines.find((row) => row.enabled);
  if (!machine) return { machineId: null };
  const row = Machines.commandRow(Machines.targetOf(machine), STATION_MESSAGE.ENTRY_CALL, { carrier_id: plateSerial });
  const created: Result = await lt.escalations.create({ ...row, metadata: { ...row.metadata, orderId }, signal_key: key });
  if (created.status >= 400) throw new Error(`call plate ${plateSerial} to ${machine.machineId}: ${created.error ?? created.status}`);
  return { machineId: machine.machineId };
}

interface Need {
  id?: string;
  metadata?: { orderId?: string; jobFiles?: unknown[] } | null;
}

/**
 * What a station's report on a plate does to its need. A pass from a person,
 * or the plate's exit down the line, resolves it as done; a fail resolves it
 * as failed; a pass the station reports waits for the exit; anything else
 * gives the need back to its queue.
 */
async function settle(station: Station, needId: string, event: Record<string, unknown>, plateSerial: string): Promise<string> {
  const name = nameOf(event);
  const done = { outcome: OUTCOME.DONE, plateSerial, serialNumber: station.serialNumber };
  if (event.outcome === STATION_STATUS.FAIL) {
    const code = String(event.fail_reason_code ?? 'station-fail');
    await resolveNeedAs(station.fleetAccount, needId, { outcome: OUTCOME.FAILED, code, serialNumber: station.serialNumber });
    return OUTCOME.FAILED;
  }
  if (event.outcome === STATION_STATUS.PASS && !name) {
    await resolveNeedAs(station.fleetAccount, needId, done);
    return OUTCOME.DONE;
  }
  if (event.outcome === STATION_STATUS.PASS) return 'noted';
  if (name === STATION_MESSAGE.PRODUCT_EXIT && event.departure_reason === DEPARTURE_REASON.NORMAL_TRANSFER) {
    await resolveNeedAs(station.fleetAccount, needId, done);
    return OUTCOME.DONE;
  }
  await releaseNeedOf(needId);
  return 'released';
}

/**
 * A station reported the end of its work on a plate, or the plate's exit. The
 * report is kept on the plate's need, then settles it.
 */
export async function closePlate(message: StationMessage): Promise<{ needId: string | null; outcome: string }> {
  const lt = await siteClient();
  const station = await stationOf(message);
  const { event } = message;
  const plateSerial = plateOf(event);
  const needId = await findNeed(station.process, { plateSerial });
  const name = nameOf(event);
  if (needId && name) await noteInOrder(station, needId, name, event);
  const outcome = needId ? await settle(station, needId, event, plateSerial) : 'none';
  if (message.rowId) await lt.escalations.resolve({ id: message.rowId, resolverPayload: { needId, outcome } });
  return { needId, outcome };
}

/** A station reported progress on a plate it holds: the report is kept on the plate's need. */
export async function notePlate(message: StationMessage): Promise<{ needId: string | null; noted: boolean }> {
  const lt = await siteClient();
  const station = await stationOf(message);
  const needId = await findNeed(station.process, { plateSerial: plateOf(message.event) });
  const noted = needId ? await noteInOrder(station, needId, nameOf(message.event) || 'report', message.event) : false;
  if (message.rowId) await lt.escalations.resolve({ id: message.rowId, resolverPayload: { needId, noted } });
  return { needId, noted };
}
