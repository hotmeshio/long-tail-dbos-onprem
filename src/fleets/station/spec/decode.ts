import { Machines, type FleetDef, type MachineIdent } from '@hotmeshio/long-tail';

import { WORKFLOW } from '../../../modules/constants';
import { ACK_RESULT, COMMUNICATION, DIRECTION, MESSAGE, RECEIPTED, SPEC_CHANNEL } from './protocol';
import { parseSpecTopic } from './topics';

const { CHANNEL, LEVEL, buildEnvelope, inspectMessage, machineTopic } = Machines;
type Inspection = Machines.Inspection;
type Message = Record<string, any>;

const LEVEL_OF: Record<string, string> = { INFO: LEVEL.INFO, WARNING: LEVEL.WARNING, CRITICAL: LEVEL.CRITICAL };
/** Reports kept on a carrier's need while the station works it. */
const NOTED: readonly string[] = [MESSAGE.PROCESS_START];
/** Reports that settle a carrier's need. */
const CLOSING: readonly string[] = [MESSAGE.PROCESS_END, MESSAGE.PRODUCT_EXIT];

/** Reads one fleet's spec messages into line-protocol inspections. */
export function specReader(root: string, fleet: FleetDef) {
  const stations = new Map(fleet.machines.map((m) => [m.address ?? m.machineId, m.machineId]));

  /** A line-protocol message from `ident`, under the spec message's own id and time. */
  function line(ident: MachineIdent, channel: string, body: Message, msg: Message, retained?: boolean): Inspection {
    const at = typeof msg.ts === 'string' ? msg.ts : typeof msg.prepared_at === 'string' ? msg.prepared_at : undefined;
    const env = buildEnvelope(ident, body, { id: String(msg.message_id), ...(at ? { at } : {}) });
    const inspected = inspectMessage(root, machineTopic(root, ident, channel), JSON.stringify(env), retained);
    const receipted = RECEIPTED.includes(String(msg.message_name));
    return { ...inspected, parsed: inspected.parsed && { ...inspected.parsed, ident }, ...(receipted ? { receiptId: String(msg.message_id) } : {}) };
  }

  /** A carrier's report: the scan asks for a job; the ack, start, end and exit are kept on its need. */
  function report(ident: MachineIdent, msg: Message): Inspection {
    const name = String(msg.message_name);
    const seen = line(ident, `${CHANNEL.REPORT}/${name}`, msg, msg);
    const ref = String(msg.message_id);
    if (name === MESSAGE.PRODUCT_ENTRY_SCAN) return { ...seen, answer: { op: MESSAGE.PROCESS_JOB_CREATE, ref, workflow: { type: WORKFLOW.PLATE_IN } } };
    const refused = name === MESSAGE.PROCESS_JOB_CREATE_ACK && msg.result === ACK_RESULT.REJECTED;
    if (CLOSING.includes(name) || refused) return { ...seen, notice: { kind: name, ref, workflow: { type: WORKFLOW.PLATE_OUT } } };
    if (NOTED.includes(name) || name === MESSAGE.PROCESS_JOB_CREATE_ACK) return { ...seen, notice: { kind: name, ref, workflow: { type: WORKFLOW.PLATE_NOTE } } };
    return seen;
  }

  /** An alarm occurrence raised or cleared, keyed by its `alarm_uuid`. */
  function alarm(ident: MachineIdent, msg: Message): Inspection {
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
      jobId: null,
    }, msg);
  }

  function presence(ident: MachineIdent, msg: Message, retained?: boolean): Inspection {
    return line(ident, CHANNEL.PRESENCE, {
      online: msg.communication_state === COMMUNICATION.ONLINE,
      sessionId: String(msg.connection_id ?? ''),
      reason: String(msg.status_reason ?? ''),
    }, msg, retained);
  }

  function decode(topic: string, payload: string, retained?: boolean): Inspection[] {
    const at = parseSpecTopic(root, topic);
    if (!at || at.direction !== DIRECTION.TO_SITE || at.siteId !== fleet.siteId || at.lineId !== fleet.fleetId) return [];
    const machineId = stations.get(at.address);
    if (!machineId) return [];
    let msg: Message;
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
    if (name === MESSAGE.ALARM_OCCURRED || name === MESSAGE.ALARM_CLEARED) return [alarm(ident, msg)];
    return [report(ident, msg)];
  }

  return { decode };
}
