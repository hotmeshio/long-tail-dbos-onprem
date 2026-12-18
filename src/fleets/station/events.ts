import { Machines } from '@hotmeshio/long-tail';

import { HANDLER, WORKFLOW } from '../../modules/constants';
import type { EventReader } from '../spec/decode';
import { ACK_RESULT, MESSAGE, SCAN_STATUS } from '../spec/protocol';

/** Reports that settle a carrier's need. */
const CLOSING: readonly string[] = [MESSAGE.PROCESS_END, MESSAGE.PRODUCT_EXIT];

/**
 * A carrier's report: a read scan asks for a job, and the end, the exit or a
 * refused job is kept on its need and settles it, each in place first. An accepted ack, a start and
 * a missed read are kept on the line only: the end carries the start time. A
 * liner scanned into a bay asks whether to use it, and one taken out clears the bay.
 */
export const stationEvents: EventReader = (ident, msg, line) => {
  const name = String(msg.message_name);
  const seen = line(ident, `${Machines.CHANNEL.REPORT}/${name}`, msg, msg);
  const ref = String(msg.message_id);
  if (name === MESSAGE.PRODUCT_ENTRY_SCAN && msg.scan_status === SCAN_STATUS.NO_READ) return [seen];
  if (name === MESSAGE.PRODUCT_ENTRY_SCAN) return [{ ...seen, answer: { op: MESSAGE.PROCESS_JOB_CREATE, ref, workflow: { type: WORKFLOW.PLATE_IN }, handle: HANDLER.PLATE_IN } }];
  if (name === MESSAGE.INPUT_MATERIAL_RECEIVED) {
    return [{ ...seen, answer: { op: MESSAGE.INPUT_MATERIAL_RECEIVED_ACK, ref, workflow: { type: WORKFLOW.MATERIAL_IN }, handle: HANDLER.MATERIAL_IN } }];
  }
  if (name === MESSAGE.INPUT_MATERIAL_REMOVED) return [{ ...seen, notice: { kind: name, ref, workflow: { type: WORKFLOW.MATERIAL_OUT }, handle: HANDLER.MATERIAL_OUT } }];
  const refused = name === MESSAGE.PROCESS_JOB_CREATE_ACK && msg.result === ACK_RESULT.REJECTED;
  if (CLOSING.includes(name) || refused) return [{ ...seen, notice: { kind: name, ref, workflow: { type: WORKFLOW.PLATE_OUT }, handle: HANDLER.PLATE_OUT } }];
  return [seen];
};
