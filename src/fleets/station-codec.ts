import { Machines, type FleetDef } from '@hotmeshio/long-tail';

import { STATION_MESSAGE, STATION_STATUS, WORKFLOW } from '../modules/constants';

type LineCodec = ReturnType<typeof Machines.genericCodec>;
type Inspection = ReturnType<LineCodec['decode']>[number];

const REPORT = 'report';

/** What a station's report asks of the site: an answer to a request, or a notice a workflow reads. */
export function routeReport(inspection: Inspection): Inspection {
  const { parsed } = inspection;
  if (!parsed || parsed.kind !== REPORT) return inspection;
  const body = (inspection.body ?? {}) as Record<string, unknown>;
  const ref = typeof body.ref === 'string' ? body.ref : undefined;
  if (parsed.key === STATION_MESSAGE.ENTRY_SCAN) {
    return { ...inspection, answer: { op: STATION_MESSAGE.JOB_CREATE, ref, workflow: { type: WORKFLOW.PLATE_IN } } };
  }
  const refused = parsed.key === STATION_MESSAGE.JOB_CREATE_ACK && body.status === STATION_STATUS.REJECTED;
  if (parsed.key === STATION_MESSAGE.PROCESS_END || refused) {
    return { ...inspection, notice: { ref, kind: parsed.key, workflow: { type: WORKFLOW.PLATE_OUT } } };
  }
  return inspection;
}

/**
 * The stations' codec: the generic wire, where a plate's entry scan is a
 * request the site answers with a job, a process end is a notice, and an
 * entry call brings a named plate to the station.
 */
export function stationCodec(root: string): (fleet: FleetDef) => LineCodec {
  return (fleet) => {
    const base = Machines.genericCodec({ root, line: fleet, rowOps: [{ op: STATION_MESSAGE.JOB_CREATE }, { op: STATION_MESSAGE.ENTRY_CALL }] });
    const codec: LineCodec = Object.create(base);
    codec.decode = (topic, payload, retained) => base.decode(topic, payload, retained).map(routeReport);
    return codec;
  };
}
