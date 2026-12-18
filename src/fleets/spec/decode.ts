import { Machines, type FleetDef, type MachineIdent } from '@hotmeshio/long-tail';

import { stableMessageId } from './envelope';
import { COMMUNICATION, DIRECTION, MESSAGE, RECEIPTED, SPEC_CHANNEL } from './protocol';
import { linesOf, parseSpecTopic } from './topics';

const { CHANNEL, JOB_EVENT, LEVEL, buildEnvelope, inspectMessage, machineTopic } = Machines;
type Inspection = Machines.Inspection;
export type SpecMessage = Record<string, any>;

const LEVEL_OF: Record<string, string> = { INFO: LEVEL.INFO, WARNING: LEVEL.WARNING, CRITICAL: LEVEL.CRITICAL };

/** How one line message is written: retained, or under its own id when one spec message makes several (only the spec message's own id is receipted). */
export interface LineOptions { retained?: boolean; id?: string }

/** Writes one line-protocol message from a machine, under the spec message's id and time. */
export type LineWriter = (ident: MachineIdent, channel: string, body: SpecMessage, msg: SpecMessage, options?: LineOptions) => Inspection;

/** What a machine kind makes of its event messages: alarms are read the same for every kind. */
export type EventReader = (ident: MachineIdent, msg: SpecMessage, line: LineWriter) => Inspection[];

/** Reads one fleet's spec messages into line-protocol inspections; `events` reads each event that is not an alarm. */
export function specReader(root: string, fleet: FleetDef, events: EventReader) {
  const machines = new Map(fleet.machines.map((m) => [m.address ?? m.machineId, m.machineId]));
  const lines = linesOf(fleet);
  /** The attempt of each event awaiting its receipt, so the receipt copies it. */
  const attempts = new Map<string, number>();

  const line: LineWriter = (ident, channel, body, msg, { retained, id } = {}) => {
    const at = typeof msg.ts === 'string' ? msg.ts : typeof msg.prepared_at === 'string' ? msg.prepared_at : undefined;
    const env = buildEnvelope(ident, body, { id: id ?? String(msg.message_id), ...(at ? { at } : {}) });
    const inspected = inspectMessage(root, machineTopic(root, ident, channel), JSON.stringify(env), retained);
    const receipted = !id && RECEIPTED.includes(String(msg.message_name));
    if (receipted) attempts.set(String(msg.message_id), Number(msg.retry ?? 0));
    return { ...inspected, parsed: inspected.parsed && { ...inspected.parsed, ident }, ...(receipted ? { receiptId: String(msg.message_id) } : {}) };
  };

  /** An alarm occurrence raised or cleared, keyed by its `alarm_uuid`. */
  function alarm(ident: MachineIdent, msg: SpecMessage): Inspection {
    const active = msg.message_name === MESSAGE.ALARM_OCCURRED;
    return line(ident, `${CHANNEL.ALARM}/${msg.alarm_uuid}`, {
      alarmId: String(msg.alarm_uuid),
      code: String(msg.alarm_code),
      level: LEVEL_OF[msg.severity] ?? LEVEL.WARNING,
      text: String(msg.message ?? ''),
      active,
      raisedAt: active ? msg.ts : msg.triggered_ts,
      clearedAt: active ? null : msg.cleared_ts ?? msg.ts,
      clearedBy: null,
      ackedBy: null,
      ackedAt: msg.ack_ts ?? null,
      zone: null,
      autoClears: false,
      action: null,
      jobId: typeof msg.action_id === 'string' ? msg.action_id : null,
    }, msg);
  }

  /** An alarm raised against an action while it held a plate: that plate was picked, so the action's watch learns it. */
  function heldPlate(ident: MachineIdent, msg: SpecMessage): Inspection[] {
    if (msg.message_name !== MESSAGE.ALARM_OCCURRED || typeof msg.action_id !== 'string' || !msg.carrier_id) return [];
    return [line(ident, CHANNEL.JOB, {
      event: JOB_EVENT.STARTED, jobId: msg.action_id, unitId: msg.action_id, orderRef: msg.action_id, recipe: null, carrierId: msg.carrier_id,
    }, msg, { id: stableMessageId(String(msg.message_id), 'held') })];
  }

  function presence(ident: MachineIdent, msg: SpecMessage, retained?: boolean): Inspection {
    return line(ident, CHANNEL.PRESENCE, {
      online: msg.communication_state === COMMUNICATION.ONLINE,
      sessionId: String(msg.connection_id ?? ''),
      reason: String(msg.status_reason ?? ''),
    }, msg, { retained });
  }

  function decode(topic: string, payload: string, retained?: boolean): Inspection[] {
    const at = parseSpecTopic(root, topic);
    if (!at || at.direction !== DIRECTION.TO_SITE || at.siteId !== fleet.siteId) return [];
    const machineId = machines.get(at.address);
    // A machine speaks only on its own production line
    if (!machineId || at.lineId !== lines.get(at.address)) return [];
    let msg: SpecMessage;
    try {
      msg = JSON.parse(payload);
    } catch {
      return [];
    }
    if (!msg || typeof msg !== 'object' || typeof msg.message_name !== 'string') return [];
    const ident = Machines.identOf(fleet, machineId);
    const name = msg.message_name;
    if (at.channel === SPEC_CHANNEL.TELEMETRY) return name === MESSAGE.CONNECTION_STATUS ? [presence(ident, msg, retained)] : [];
    if (at.channel !== SPEC_CHANNEL.EVENTS) return [];
    // The plate an action held goes first, so a watch the alarm ends has already read it
    if (name === MESSAGE.ALARM_OCCURRED || name === MESSAGE.ALARM_CLEARED) return [...heldPlate(ident, msg), alarm(ident, msg)];
    return events(ident, msg, line);
  }

  /** The attempt a receipted event arrived as; forgotten once the receipt is written. */
  function retryOf(messageId: string): number {
    const attempt = attempts.get(messageId) ?? 0;
    attempts.delete(messageId);
    return attempt;
  }

  return { decode, retryOf };
}
