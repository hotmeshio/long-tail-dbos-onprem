import { Machines, type MachineIdent } from '@hotmeshio/long-tail';

import { ACK_RESULT, EXECUTION_STATUS, MESSAGE, PROCESS_OUTCOME, stableMessageId, type EventReader, type LineWriter, type SpecMessage } from '../spec';
import { defectReason } from './catalog';
import type { SentMoves } from './encode';

const { CHANNEL, JOB_EVENT, JOB_RESULT, REPLY_STATUS } = Machines;

/**
 * What the gantry says, read into the line protocol's events for one action
 * (`process_job_id` is the handoff's job id):
 *
 *   gantry message                             line event                   on the action's handoff
 *   process_job_create_ack ACCEPTED        →   reply accepted               claimed; the ready it spent ends
 *     (the ack answers the job's message id in responding_to_uuid, which names the command)
 *   process_job_create_ack REJECTED        →   reply refused, job withdrawn dispatch refused
 *   process_start (plate read at pick)     →   job started, carrierId       item started
 *   processing_event_occurred              →   job progress, stage          item stage:<event code>
 *   process_end COMPLETED PASS             →   job arrived, job finished    resolved: received
 *   process_end otherwise                  →   job withdrawn, reason        resolved: withdrawn
 *   product_exit                           →   job released                 the printed plate is on the outfeed
 *   ready_for_work                         →   ready                        the next action may be sent
 *   anything else                          →   report/<name>                kept in the event stream
 */
export function gantryEvents(sent: SentMoves): EventReader {
  return (ident, msg, line) => {
    const name = String(msg.message_name);
    const job = jobWriter(ident, msg, line);
    switch (name) {
      case MESSAGE.PROCESS_JOB_CREATE_ACK: {
        const accepted = msg.result === ACK_RESULT.ACCEPTED;
        const reason = String(msg.reason_code ?? msg.reason ?? '');
        const cmdId = typeof msg.command_id === 'string' ? msg.command_id : sent.cmdOf(msg.responding_to_uuid);
        const reply = cmdId ? [line(ident, CHANNEL.REPLY, { cmdId, status: accepted ? REPLY_STATUS.ACCEPTED : REPLY_STATUS.REFUSED, reason }, msg)] : [];
        return accepted ? reply : [...reply, job(JOB_EVENT.WITHDRAWN, { reason }, 'withdrawn')];
      }
      case MESSAGE.PROCESS_START:
        return [job(JOB_EVENT.STARTED, {})];
      case MESSAGE.PROCESSING_EVENT_OCCURRED:
        return [job(JOB_EVENT.PROGRESS, { stage: String(msg.event_code), detail: { sequence: msg.event_sequence ?? null, carrierId: msg.carrier_id ?? null } })];
      case MESSAGE.PROCESS_END: {
        const passed = msg.execution_status === EXECUTION_STATUS.COMPLETED && msg.outcome === PROCESS_OUTCOME.PASS;
        if (!passed) return [job(JOB_EVENT.WITHDRAWN, { reason: msg.fail_reason_code ? defectReason(msg.fail_reason_code) : String(msg.execution_status ?? 'failed') })];
        const placed = msg.payload?.placed_carrier_id ?? null;
        return [job(JOB_EVENT.ARRIVED, {}), job(JOB_EVENT.FINISHED, { result: JOB_RESULT.OK, detail: { placedCarrierId: placed } }, 'finished')];
      }
      case MESSAGE.PRODUCT_EXIT:
        return [job(JOB_EVENT.RELEASED, {})];
      case MESSAGE.READY_FOR_WORK:
        return [line(ident, CHANNEL.READY, { ready: true }, msg)];
      default:
        return [line(ident, `${CHANNEL.REPORT}/${name}`, msg, msg)];
    }
  };
}

/** Writes the job events of one gantry message; a second event from the same message takes its own id. */
function jobWriter(ident: MachineIdent, msg: SpecMessage, line: LineWriter) {
  const jobId = String(msg.process_job_id ?? '');
  return (event: string, extra: Record<string, unknown>, suffix?: string) => line(ident, CHANNEL.JOB, {
    event,
    jobId,
    unitId: String(msg.product_id ?? jobId),
    orderRef: jobId,
    recipe: null,
    carrierId: msg.carrier_id ?? null,
    ...extra,
  }, msg, suffix ? { id: stableMessageId(String(msg.message_id), suffix) } : {});
}
