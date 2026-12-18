import { Machines, type MachineIdent } from '@hotmeshio/long-tail';

import { GANTRY_STAGE, HANDLER, WORKFLOW } from '../../modules/constants';
import { ACK_RESULT, MESSAGE, SCAN_STATUS, stableMessageId, type EventReader, type LineWriter, type SpecMessage } from '../spec';
import { ACTION_TYPE, type SentMoves } from './encode';

const { CHANNEL, JOB_EVENT, JOB_RESULT, REPLY_STATUS } = Machines;

/** The fields of a `gantry_state`, as a reply's data or a notice's event. */
const STATE_FIELDS = ['state_known', 'mode', 'current_action', 'queued_actions', 'gripper_carrier_id', 'nest_capacity', 'nest', 'magazine_blanks'] as const;
export const stateOf = (msg: SpecMessage): Record<string, unknown> =>
  Object.fromEntries(STATE_FIELDS.map((field) => [field, msg[field] ?? null]));

/**
 * What the gantry says, read into the line protocol's events for one action.
 * Every report of an action names it by `action_id`, the handoff's job id:
 *
 *   gantry message                           line event                         on the action
 *   schedule_gantry_ack ACCEPTED         →   reply accepted                     claimed
 *   schedule_gantry_ack REJECTED         →   reply refused, job withdrawn       dispatch refused
 *   product_unload                       →   job started, then arrived,         the printed plate is in the nest,
 *                                            and a notice                       in the site's record of it
 *     action_type unload                     and job progress, stage bare       ends it: the bed is bare
 *   product_placed                       →   job progress, stage placed         ends it: the plate seated, read
 *     on a load                              and job arrived                    closes its handoff
 *   product_exit                         →   job released, and a notice         the plate left the nest and the record
 *   gantry_state answering a request     →   reply with the state as data       resolves the request's row
 *   gantry_state on its own              →   report, and a notice               the site reconciles its record
 *   anything else                        →   report/<name>                      kept in the event stream
 *
 * `product_exit` names no action: its finished print finds the action that
 * unloaded it. A load has no unload, so its placed report closes its handoff.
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
        const swap = msg.action_type === ACTION_TYPE.SWAP;
        const unloaded = [
          job(JOB_EVENT.STARTED, {}, 'started'),
          job(JOB_EVENT.ARRIVED, { result: JOB_RESULT.OK, detail: { swap } }),
          noticed(ident, msg, line, WORKFLOW.GANTRY_UNLOAD, HANDLER.GANTRY_UNLOAD),
        ];
        return swap ? unloaded : [...unloaded, job(JOB_EVENT.PROGRESS, { stage: GANTRY_STAGE.BARE, carrierId: null }, 'bare')];
      }
      case MESSAGE.PRODUCT_PLACED: {
        const read = msg.scan_status === SCAN_STATUS.READ;
        const seated = read ? msg.carrier_id ?? null : null;
        const detail = { unloadedCarrierId: msg.unloaded_carrier_id ?? null, result: msg.result ?? null, reasonCode: msg.reason_code ?? null, scanStatus: msg.scan_status ?? null };
        const placed = job(JOB_EVENT.PROGRESS, { stage: GANTRY_STAGE.PLACED, carrierId: seated, detail });
        // A load expected no plate, so its arrival names none
        return sent.isLoad(msg.action_id) ? [placed, job(JOB_EVENT.ARRIVED, { result: JOB_RESULT.OK, carrierId: null }, 'arrived')] : [placed];
      }
      case MESSAGE.PRODUCT_EXIT:
        return [
          jobWriter(ident, msg, line, sent.actionOf(msg.process_job_id))(JOB_EVENT.RELEASED, {}),
          noticed(ident, msg, line, WORKFLOW.GANTRY_EXIT, HANDLER.GANTRY_EXIT),
        ];
      case MESSAGE.GANTRY_STATE: {
        const cmdId = sent.cmdOf(msg.responding_to_uuid);
        if (cmdId) return [line(ident, CHANNEL.REPLY, { cmdId, status: REPLY_STATUS.ACCEPTED, reason: '', data: stateOf(msg) }, msg)];
        const seen = line(ident, `${CHANNEL.REPORT}/${name}`, msg, msg);
        return [{ ...seen, notice: { kind: name, ref: String(msg.message_id), workflow: { type: WORKFLOW.GANTRY_STATE }, handle: HANDLER.GANTRY_STATE } }];
      }
      default:
        return [line(ident, `${CHANNEL.REPORT}/${name}`, msg, msg)];
    }
  };
}

/** The message as a report of its own, under its own id, that the site's record of the nest takes in place. */
function noticed(ident: MachineIdent, msg: SpecMessage, line: LineWriter, workflow: string, handle: string) {
  const id = stableMessageId(String(msg.message_id), 'nest');
  const seen = line(ident, `${CHANNEL.REPORT}/${msg.message_name}`, msg, msg, { id });
  return { ...seen, notice: { kind: String(msg.message_name), ref: id, workflow: { type: workflow }, handle } };
}

/**
 * Writes the job events of one gantry message, under its action; a second
 * event from the same message takes its own id. An exit found by its finished
 * print is written as its action's one unit, as the unload held it.
 */
function jobWriter(ident: MachineIdent, msg: SpecMessage, line: LineWriter, actionId?: string) {
  const jobId = String(actionId ?? msg.action_id ?? msg.process_job_id ?? '');
  return (event: string, extra: Record<string, unknown>, suffix?: string) => line(ident, CHANNEL.JOB, {
    event,
    jobId,
    unitId: String(actionId ?? msg.product_id ?? jobId),
    orderRef: jobId,
    recipe: null,
    carrierId: msg.carrier_id ?? null,
    ...extra,
  }, msg, suffix ? { id: stableMessageId(String(msg.message_id), suffix) } : {});
}
