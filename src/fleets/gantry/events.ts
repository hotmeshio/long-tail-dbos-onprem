import { Machines, type MachineIdent } from '@hotmeshio/long-tail';

import { GANTRY_STAGE } from '../../modules/constants';
import { ACK_RESULT, MESSAGE, SCAN_STATUS, stableMessageId, type EventReader, type LineWriter, type SpecMessage } from '../spec';
import { ACTION_TYPE, type SentMoves } from './encode';

const { CHANNEL, JOB_EVENT, JOB_RESULT, REPLY_STATUS } = Machines;

/**
 * What the gantry says, read into the line protocol's events for one action.
 * Every report names the action by `action_id`, the handoff's job id:
 *
 *   gantry message                             line event                   on the action's handoff
 *   schedule_gantry_ack ACCEPTED           →   reply accepted               claimed
 *   schedule_gantry_ack REJECTED           →   reply refused, job withdrawn dispatch refused
 *   product_unload                         →   job started, then arrived    resolved: received
 *     (carrier_id the plate taken off; placed_carrier_id the blank seated, null when it left the bed bare)
 *   product_entry_scan (placement)         →   job progress, stage placed   the plate seated, read
 *     and, for a load, job arrived                                         resolved: received
 *   product_exit                           →   job released                 the printed plate is on the outfeed
 *   anything else                          →   report/<name>                kept in the event stream
 *
 * The action is the handoff's one unit. A load has no unload: its placement
 * scan ends it, and closes its handoff.
 */
export function gantryEvents(sent: SentMoves): EventReader {
  return (ident, msg, line) => {
    const name = String(msg.message_name);
    const job = jobWriter(ident, msg, line);
    switch (name) {
      case MESSAGE.SCHEDULE_GANTRY_ACK: {
        const accepted = msg.result === ACK_RESULT.ACCEPTED;
        const reason = String(msg.reason_code ?? '');
        const cmdId = sent.cmdOf(msg.action_id) ?? sent.cmdOf(msg.responding_to_uuid);
        const reply = cmdId ? [line(ident, CHANNEL.REPLY, { cmdId, status: accepted ? REPLY_STATUS.ACCEPTED : REPLY_STATUS.REFUSED, reason }, msg)] : [];
        return accepted ? reply : [...reply, job(JOB_EVENT.WITHDRAWN, { reason }, 'withdrawn')];
      }
      case MESSAGE.PRODUCT_UNLOAD: {
        const placed = typeof msg.placed_carrier_id === 'string' && msg.placed_carrier_id ? msg.placed_carrier_id : null;
        const detail = { placedCarrierId: placed, swap: msg.action_type === ACTION_TYPE.SWAP };
        return [job(JOB_EVENT.STARTED, {}, 'started'), job(JOB_EVENT.ARRIVED, { result: JOB_RESULT.OK, detail })];
      }
      case MESSAGE.PRODUCT_ENTRY_SCAN: {
        const read = msg.scan_status === SCAN_STATUS.READ;
        const seated = read ? msg.carrier_id ?? null : null;
        const placed = job(JOB_EVENT.PROGRESS, { stage: GANTRY_STAGE.PLACED, carrierId: seated, detail: { carrierId: seated, scanStatus: msg.scan_status ?? null } });
        // A load expected no plate, so its arrival names none
        return sent.isLoad(msg.action_id) ? [placed, job(JOB_EVENT.ARRIVED, { result: JOB_RESULT.OK, carrierId: null }, 'arrived')] : [placed];
      }
      case MESSAGE.PRODUCT_EXIT:
        return [job(JOB_EVENT.RELEASED, {})];
      default:
        return [line(ident, `${CHANNEL.REPORT}/${name}`, msg, msg)];
    }
  };
}

/** Writes the job events of one gantry message, under its action; a second event from the same message takes its own id. */
function jobWriter(ident: MachineIdent, msg: SpecMessage, line: LineWriter) {
  const jobId = String(msg.action_id ?? msg.process_job_id ?? '');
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
