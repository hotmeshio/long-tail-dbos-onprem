import { Machines } from '@hotmeshio/long-tail';

import { HANDLER, WORKFLOW } from '../../modules/constants';
import type { EventReader } from '../spec/decode';
import { ACK_RESULT, MESSAGE, SCAN_STATUS } from '../spec/protocol';

/** Reports that settle a carrier's need. */
const CLOSING: readonly string[] = [MESSAGE.PROCESS_END, MESSAGE.PRODUCT_EXIT];

/**
 * A carrier's report: a read scan asks for a job, and the end, the exit or a
 * refused job is kept on its need and settles it, each in place first. An accepted ack, a start and
 * a missed read are kept on the line only: the end carries the start time.
 */
export const stationEvents: EventReader = (ident, msg, line) => {
  const name = String(msg.message_name);
  const seen = line(ident, `${Machines.CHANNEL.REPORT}/${name}`, msg, msg);
  const ref = String(msg.message_id);
  if (name === MESSAGE.PRODUCT_ENTRY_SCAN && msg.scan_status === SCAN_STATUS.NO_READ) return [seen];
  if (name === MESSAGE.PRODUCT_ENTRY_SCAN) return [{ ...seen, answer: { op: MESSAGE.PROCESS_JOB_CREATE, ref, workflow: { type: WORKFLOW.PLATE_IN }, handle: HANDLER.PLATE_IN } }];
  const refused = name === MESSAGE.PROCESS_JOB_CREATE_ACK && msg.result === ACK_RESULT.REJECTED;
  if (CLOSING.includes(name) || refused) return [{ ...seen, notice: { kind: name, ref, workflow: { type: WORKFLOW.PLATE_OUT }, handle: HANDLER.PLATE_OUT } }];
  return [seen];
};
