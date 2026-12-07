import { Machines, createClient, type LTClient } from '@hotmeshio/long-tail';

import { workflowBotId } from '../config/workflow-bot';
import { FLEET, NO_OPEN_NEED, OUTCOME, STATION_CLAIM_MINUTES, STATION_MESSAGE, STATION_STATUS } from '../modules/constants';
import type { StationMessage } from '../floor/plate-request';
import { loadConfig } from '../modules/config';
import { botExternalIdOf } from './fleet';
import { findNeed, releaseNeedOf, resolveNeedAs } from './needs';

type Result = { status: number; data?: unknown; error?: string };

export type { StationMessage } from '../floor/plate-request';

interface Station {
  process: string;
  serialNumber: string;
  botExternalId: string;
}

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
  return { process: machine.process, serialNumber, botExternalId: botExternalIdOf(siteId, lineId, serialNumber) };
}

const plateOf = (event: Record<string, unknown>) => String(event.carrier_id ?? event.plateSerial ?? '');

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
    assignee: station.botExternalId,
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
 * A station finished with a plate. A pass or a fail resolves the plate's need
 * as the station; a refused job gives the need back to its queue.
 */
export async function closePlate(message: StationMessage): Promise<{ needId: string | null; outcome: string }> {
  const lt = await siteClient();
  const station = await stationOf(message);
  const { event } = message;
  const plateSerial = plateOf(event);
  const needId = await findNeed(station.process, { plateSerial });
  let outcome = 'none';
  if (needId && event.outcome === STATION_STATUS.PASS) {
    await resolveNeedAs(station.botExternalId, needId, { outcome: OUTCOME.DONE, plateSerial, serialNumber: station.serialNumber });
    outcome = OUTCOME.DONE;
  } else if (needId && event.outcome === STATION_STATUS.FAIL) {
    const code = String(event.fail_reason_code ?? 'station-fail');
    await resolveNeedAs(station.botExternalId, needId, { outcome: OUTCOME.FAILED, code, serialNumber: station.serialNumber });
    outcome = OUTCOME.FAILED;
  } else if (needId) {
    await releaseNeedOf(needId);
    outcome = 'released';
  }
  if (message.rowId) await lt.escalations.resolve({ id: message.rowId, resolverPayload: { needId, outcome } });
  return { needId, outcome };
}
