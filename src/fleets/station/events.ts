import { Machines } from '@hotmeshio/long-tail';

import { WORKFLOW } from '../../modules/constants';
import type { EventReader } from '../spec/decode';
import { ACK_RESULT, MESSAGE, SCAN_STATUS } from '../spec/protocol';

/** Reports kept on a carrier's need while the station works it. */
const NOTED: readonly string[] = [MESSAGE.PROCESS_START];
/** Reports that settle a carrier's need. */
const CLOSING: readonly string[] = [MESSAGE.PROCESS_END, MESSAGE.PRODUCT_EXIT];

/** A carrier's report: a read scan asks for a job; the ack, start, end and exit are kept on its need. A missed read is only kept on the line. */
export const stationEvents: EventReader = (ident, msg, line) => {
  const name = String(msg.message_name);
  const seen = line(ident, `${Machines.CHANNEL.REPORT}/${name}`, msg, msg);
  const ref = String(msg.message_id);
  if (name === MESSAGE.PRODUCT_ENTRY_SCAN && msg.scan_status === SCAN_STATUS.NO_READ) return [seen];
  if (name === MESSAGE.PRODUCT_ENTRY_SCAN) return [{ ...seen, answer: { op: MESSAGE.PROCESS_JOB_CREATE, ref, workflow: { type: WORKFLOW.PLATE_IN } } }];
  const refused = name === MESSAGE.PROCESS_JOB_CREATE_ACK && msg.result === ACK_RESULT.REJECTED;
  if (CLOSING.includes(name) || refused) return [{ ...seen, notice: { kind: name, ref, workflow: { type: WORKFLOW.PLATE_OUT } } }];
  if (NOTED.includes(name) || name === MESSAGE.PROCESS_JOB_CREATE_ACK) return [{ ...seen, notice: { kind: name, ref, workflow: { type: WORKFLOW.PLATE_NOTE } } }];
  return [seen];
};
