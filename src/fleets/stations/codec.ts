import { Machines, type FleetDef } from '@hotmeshio/long-tail';

import { STATION_MESSAGE, STATION_RECEIPT_CHANNEL, STATION_STATUS, WORKFLOW } from '../../modules/constants';
import { commandCodec, type LineCodec } from '../command-codec';
import { STATION_COMMANDS } from './commands';

type Inspection = ReturnType<LineCodec['decode']>[number];

const REPORT = 'report';

/** Reports that close a plate's need, or give it back. */
const CLOSING: readonly string[] = [STATION_MESSAGE.PROCESS_END, STATION_MESSAGE.PRODUCT_EXIT];
/** Reports kept on the plate's need while the station works it. */
const NOTED: readonly string[] = [STATION_MESSAGE.JOB_CREATE_ACK, STATION_MESSAGE.PROCESS_START];

/**
 * What a station's report asks of the site. The entry scan is a request the
 * site answers with a job, under the scan's own ref. Every later report on the
 * plate is a notice for the need the scan claimed. Each report names itself in
 * the event the workflow reads, and is confirmed once the site is done with it.
 */
export function routeReport(inspection: Inspection): Inspection {
  const { parsed } = inspection;
  if (!parsed || parsed.kind !== REPORT || !inspection.body) return inspection;
  const envelope = inspection.body;
  const key = parsed.key ?? '';
  const body = { message_name: key, ...(envelope.body ?? {}) } as Record<string, unknown>;
  const seen: Inspection = { ...inspection, body: { ...envelope, body }, ...(envelope.id ? { receiptId: envelope.id } : {}) };
  if (key === STATION_MESSAGE.ENTRY_SCAN) {
    const ref = typeof body.ref === 'string' ? body.ref : undefined;
    return { ...seen, answer: { op: STATION_MESSAGE.JOB_CREATE, ref, workflow: { type: WORKFLOW.PLATE_IN } } };
  }
  const refused = key === STATION_MESSAGE.JOB_CREATE_ACK && body.result === STATION_STATUS.REJECTED;
  if (CLOSING.includes(key) || refused) return { ...seen, notice: { kind: key, workflow: { type: WORKFLOW.PLATE_OUT } } };
  if (NOTED.includes(key)) return { ...seen, notice: { kind: key, workflow: { type: WORKFLOW.PLATE_NOTE } } };
  return seen;
}

/**
 * The stations' codec: the generic wire, where a plate's entry scan is a
 * request the site answers with a job, the reports after it are notices for
 * the plate's need, an entry call brings a named plate to the station, and
 * the site confirms each report with an `event_receipt`.
 */
export function stationCodec(root: string): (fleet: FleetDef) => LineCodec {
  return (fleet) => {
    const base = commandCodec(root, fleet, STATION_COMMANDS);
    const codec: LineCodec = Object.create(base);
    codec.decode = (topic, payload, retained) => base.decode(topic, payload, retained).map(routeReport);
    codec.receipt = (ident, messageIds) => [{
      topic: Machines.machineTopic(root, ident, STATION_RECEIPT_CHANNEL),
      payload: JSON.stringify(Machines.buildEnvelope(ident, { message_name: STATION_MESSAGE.EVENT_RECEIPT, message_ids: messageIds })),
    }];
    return codec;
  };
}
