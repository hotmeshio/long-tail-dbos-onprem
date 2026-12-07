import { describe, expect, it } from 'vitest';

import { routeReport, stationCodec } from '../../../../src/fleets/stations/codec';
import { STATION_MESSAGE, STATION_STATUS, WORKFLOW } from '../../../../src/modules/constants';
import { rowOpNames } from '../../../helpers/row-ops';

type Inspection = Parameters<typeof routeReport>[0];
const REF = 'PLT-7';

const inspection = (kind: string, key: string, body?: Record<string, unknown>): Inspection =>
  ({ topic: `site-1/stations/edge-01/${key}`, parsed: { kind, key }, body }) as unknown as Inspection;
const report = (key: string, body?: Record<string, unknown>) => inspection('report', key, body);

describe('routeReport', () => {
  it('answers an entry scan with a job, through the workflow that takes a plate in', () => {
    const scan = report(STATION_MESSAGE.ENTRY_SCAN, { ref: REF });
    expect(routeReport(scan)).toEqual({
      ...scan,
      answer: { op: STATION_MESSAGE.JOB_CREATE, ref: REF, workflow: { type: WORKFLOW.PLATE_IN } },
    });
  });

  it('turns a process end into a notice for the workflow that takes a plate out', () => {
    const end = report(STATION_MESSAGE.PROCESS_END, { ref: REF, outcome: STATION_STATUS.PASS });
    expect(routeReport(end)).toEqual({
      ...end,
      notice: { ref: REF, kind: STATION_MESSAGE.PROCESS_END, workflow: { type: WORKFLOW.PLATE_OUT } },
    });
  });

  it('turns a refused job into the same notice', () => {
    const refused = report(STATION_MESSAGE.JOB_CREATE_ACK, { ref: REF, result: STATION_STATUS.REJECTED });
    expect(routeReport(refused)).toMatchObject({
      notice: { ref: REF, kind: STATION_MESSAGE.JOB_CREATE_ACK, workflow: { type: WORKFLOW.PLATE_OUT } },
    });
  });

  it('passes an accepted job through', () => {
    const accepted = report(STATION_MESSAGE.JOB_CREATE_ACK, { ref: REF, result: STATION_STATUS.ACCEPTED });
    expect(routeReport(accepted)).toBe(accepted);
  });

  it.each([STATION_MESSAGE.PROCESS_START, STATION_MESSAGE.PRODUCT_EXIT])('passes a %s report through', (key) => {
    const other = report(key, { ref: REF });
    expect(routeReport(other)).toBe(other);
  });

  it('passes through a message that is no report', () => {
    const state = inspection('state', STATION_MESSAGE.ENTRY_SCAN, { ref: REF });
    expect(routeReport(state)).toBe(state);
  });

  it('passes through a message the wire could not parse', () => {
    const unparsed = { topic: 'site-1/unknown' } as unknown as Inspection;
    expect(routeReport(unparsed)).toBe(unparsed);
  });

  it('leaves the ref empty when the report has no body or a ref that is no string', () => {
    expect(routeReport(report(STATION_MESSAGE.ENTRY_SCAN))).toMatchObject({ answer: { ref: undefined } });
    expect(routeReport(report(STATION_MESSAGE.PROCESS_END, { ref: 7 }))).toMatchObject({ notice: { ref: undefined } });
  });
});

describe('stationCodec', () => {
  const codec = stationCodec('line/v1')({ siteId: 'site-1', fleetId: 'stations', machines: [] });

  it('declares the commands a station takes: the call for a plate, and the job that answers a scan', () => {
    expect(rowOpNames(codec)).toEqual([STATION_MESSAGE.ENTRY_CALL, STATION_MESSAGE.JOB_CREATE]);
    expect(codec.controlOps).toEqual([]);
  });

  it('routes the reports it decodes', () => {
    const topic = 'line/v1/site-1/stations/edge-01/report/product_entry_scan';
    const payload = JSON.stringify({ source: { siteId: 'site-1', lineId: 'stations', machineId: 'edge-01' }, body: { ref: REF } });
    const answers = codec.decode(topic, payload, false).map((seen) => seen.answer?.op).filter(Boolean);
    expect(answers).toEqual([STATION_MESSAGE.JOB_CREATE]);
  });
});
