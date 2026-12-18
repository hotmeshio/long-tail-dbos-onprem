import { KnowledgeApi, Machines, createClient } from '@hotmeshio/long-tail';

import { workflowBotId } from '../../config/workflow-bot';
import { ACK_RESULT, MATERIAL_REASON, MESSAGE } from '../../fleets/spec/protocol';
import type { StationMessage } from '../../floor/plate-request';
import { GLUE, GLUE_POT_LIFE_HOURS } from '../../modules/constants';

const HOUR_MS = 3_600_000;

/** A liner of mixed glue the prep station registered: its batch, and when it stops being good. */
export interface Liner {
  linerId: string;
  materialId: string;
  lotNumber: string;
  quantity: number | null;
  unitOfMeasure: string;
  validUntil: string;
  /** The lots of the parts mixed into it, as the prep station scanned them. */
  components: string[];
  registeredAt: string;
}

/** What the prep station sends for one liner. Without `validUntil`, the glue is good for its pot life from `mixedAt`. */
export interface LinerRequest {
  linerId: string;
  lotNumber: string;
  materialId?: string;
  quantity?: number;
  unitOfMeasure?: string;
  mixedAt?: string;
  validUntil?: string;
  components?: string[];
}

/** A liner loaded in one of a station's bays. */
export interface LoadedLot {
  bay: string;
  linerId: string;
  materialId: string;
  lotNumber: string;
  validUntil: string;
  loadedAt: string;
}

const stamp = (name: string, raw: string | undefined, fallback: Date): Date => {
  const at = raw ? new Date(raw) : fallback;
  if (Number.isNaN(at.getTime())) throw new Error(`${name} must be a date and time, got "${raw}"`);
  return at;
};

/** A registration from the prep station's request; throws on a liner or batch it cannot name. */
export function linerOf(request: LinerRequest, now = new Date()): Liner {
  if (!request.linerId) throw new Error('a liner needs its id');
  if (!request.lotNumber) throw new Error(`liner ${request.linerId} needs its glue batch`);
  const mixedAt = stamp('mixedAt', request.mixedAt, now);
  const validUntil = request.validUntil ? stamp('validUntil', request.validUntil, now) : new Date(mixedAt.getTime() + GLUE_POT_LIFE_HOURS * HOUR_MS);
  return {
    linerId: request.linerId,
    materialId: request.materialId || GLUE.MATERIAL,
    lotNumber: request.lotNumber,
    quantity: request.quantity ?? null,
    unitOfMeasure: request.unitOfMeasure || GLUE.UNIT,
    validUntil: validUntil.toISOString(),
    components: request.components ?? [],
    registeredAt: now.toISOString(),
  };
}

/** Register one liner, replacing any registration it had. */
export async function registerLiner(request: LinerRequest): Promise<Liner> {
  const liner = linerOf(request);
  const stored = await KnowledgeApi.storeEntry({ domain: GLUE.LINERS, key: liner.linerId, data: liner as unknown as Record<string, unknown>, replace: true });
  if (stored.status >= 400) throw new Error(`register liner ${liner.linerId}: ${stored.error ?? stored.status}`);
  return liner;
}

async function readEntry<T>(domain: string, key: string): Promise<T | null> {
  const read = await KnowledgeApi.getEntry({ domain, key });
  if (read.status >= 400) throw new Error(`read ${domain}/${key}: ${read.error ?? read.status}`);
  return ((read.data as { data?: T } | null | undefined)?.data ?? null);
}

/**
 * The site's answer to a liner scanned into a bay: its batch when it is
 * registered and still good, else REJECTED with why. Its fields follow
 * `input_material_received_ack`.
 */
export function materialAnswer(event: Record<string, unknown>, liner: Liner | null, now = new Date()): Record<string, unknown> {
  const reason = !liner ? MATERIAL_REASON.NOT_REGISTERED : Date.parse(liner.validUntil) <= now.getTime() ? MATERIAL_REASON.EXPIRED : null;
  return {
    responding_to_uuid: event.message_id ?? null,
    carrier_id: event.carrier_id ?? null,
    location_id: event.location_id ?? null,
    result: reason ? ACK_RESULT.REJECTED : ACK_RESULT.ACCEPTED,
    reason_code: reason,
    material_id: liner?.materialId ?? null,
    lot_number: liner?.lotNumber ?? null,
    quantity: liner?.quantity ?? null,
    unit_of_measure: liner?.unitOfMeasure ?? null,
    valid_until: liner?.validUntil ?? null,
  };
}

/** A liner scanned into a bay: answered from its registration, and an accepted one kept as loaded in that bay. */
export async function answerMaterial(message: StationMessage, now = new Date()): Promise<Record<string, unknown>> {
  const linerId = String(message.event.carrier_id ?? '');
  const liner = linerId ? await readEntry<Liner>(GLUE.LINERS, linerId) : null;
  const answer = materialAnswer(message.event, liner, now);
  if (liner && answer.result === ACK_RESULT.ACCEPTED) {
    const bay = String(message.event.location_id ?? '');
    const lot: Omit<LoadedLot, 'bay'> = { linerId, materialId: liner.materialId, lotNumber: liner.lotNumber, validUntil: liner.validUntil, loadedAt: now.toISOString() };
    const kept = await KnowledgeApi.setField({ domain: GLUE.BAYS, key: message.machineId, path: `bays.${bay}`, value: lot });
    if (kept.status >= 400) throw new Error(`keep ${linerId} in ${message.machineId} bay ${bay}: ${kept.error ?? kept.status}`);
  }
  return answer;
}

/** A parked load: answered on its row, so the gateway sends the answer to the station. */
export async function answerMaterialRow(message: StationMessage): Promise<Record<string, unknown>> {
  const answer = await answerMaterial(message);
  if (message.rowId) {
    const lt = createClient({ auth: { userId: await workflowBotId() } });
    const answered = await lt.escalations.accumulate({ id: message.rowId, ...Machines.answerItem(answer, MESSAGE.INPUT_MATERIAL_RECEIVED_ACK) });
    if (answered.status >= 400) throw new Error(`answer station ${message.machineId}: ${answered.error ?? answered.status}`);
  }
  return answer;
}

/** A liner taken out of its bay. A bay already empty stays empty. */
export async function removeMaterial(message: StationMessage): Promise<{ removed: boolean }> {
  const bay = String(message.event.location_id ?? '');
  const removed = await KnowledgeApi.removeField({ domain: GLUE.BAYS, key: message.machineId, path: `bays.${bay}` });
  if (removed.status >= 400 && removed.status !== 404) throw new Error(`clear ${message.machineId} bay ${bay}: ${removed.error ?? removed.status}`);
  return { removed: removed.status < 400 };
}

/** The glue loaded at a station now, bay by bay: the batches an insole it ends was glued from. */
export async function loadedLots(machineId: string): Promise<LoadedLot[]> {
  const entry = await readEntry<{ bays?: Record<string, Omit<LoadedLot, 'bay'>> }>(GLUE.BAYS, machineId);
  return Object.entries(entry?.bays ?? {}).map(([bay, lot]) => ({ bay, ...lot }));
}
