import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ACK_RESULT, DEPARTURE, EXECUTION_STATUS, MESSAGE, PROCESS_OUTCOME, REASON_CODE, SCAN_STATUS, SEVERITY } from '../../../../src/fleets/spec';
import { SCAN_TRIES, STATION_PROFILE } from '../../../../src/fleets/station/catalog';
import { PROCESS } from '../../../../src/modules/constants';
import { AREA, STATION_FAULT, type TrialProgram } from '../../../../src/trials';
import { keysOf, specKeysOf } from '../../../fixtures/spec-keys';
import { spyOnLog } from '../../../helpers/log-spy';
import { makeStationHarness, type StationHarness } from '../../../helpers/station-harness';
import { programsOf, striking } from '../../../helpers/trial-program';

const { PRODUCT_ENTRY_SCAN, PROCESS_JOB_CREATE_ACK, PROCESS_START, PROCESS_END, PRODUCT_EXIT, ALARM_OCCURRED, ALARM_CLEARED } = MESSAGE;
const EDGE = 'trim-01';
const MOUNT = 'cover-01';
const UNIT = { unitId: 'A-1042-1', attempt: 1 };

let rig: StationHarness;

const EDGING = STATION_PROFILE[PROCESS.TRIMMING];
const MOUNTING = STATION_PROFILE[PROCESS.COVERING];

/** One plate of a trial's unit at a station, scanned and answered. */
async function open(program: TrialProgram, unit = UNIT, at: { process: string; station: string } = { process: PROCESS.TRIMMING, station: EDGE }): Promise<void> {
  rig = makeStationHarness({ programs: programsOf(program) });
  await rig.start();
  rig.arrive(at.process, 'PL-7', 'need-1', unit);
  await rig.settle();
  await rig.answer(at.station);
}

const fault = (kind: string, overrides: Partial<TrialProgram> = {}) => striking(AREA.STATION, kind, overrides);

beforeEach(() => { spyOnLog(); });

afterEach(async () => {
  await rig.settle();
  await rig.stop();
  vi.restoreAllMocks();
});

describe('MockStation faults a trial programs', () => {
  it('fails the plate with its defect code and takes it off the line', async () => {
    await open(fault(STATION_FAULT.QUALITY_FAIL));
    expect(rig.names(EDGE)).toEqual([PRODUCT_ENTRY_SCAN, PROCESS_JOB_CREATE_ACK, PROCESS_START, PROCESS_END, PRODUCT_EXIT]);
    const [end] = rig.events(EDGE, PROCESS_END);
    expect(end).toMatchObject({ outcome: PROCESS_OUTCOME.FAIL, fail_reason_code: EDGING.defect, defect_catalog_version: '1' });
    expect(end.payload.trim_offset_mm).toMatchObject({ in_spec: false });
    expect(rig.events(EDGE, PRODUCT_EXIT)[0]).toMatchObject({ departure_reason: DEPARTURE.MANUAL_REMOVAL, destination_station_id: null });
    expect(rig.events(MOUNT, PRODUCT_ENTRY_SCAN)).toEqual([]);
  });

  it('pauses under a WARNING alarm it clears, then finishes', async () => {
    await open(fault(STATION_FAULT.PAUSED));
    const [raised] = rig.events(EDGE, ALARM_OCCURRED);
    const [cleared] = rig.events(EDGE, ALARM_CLEARED);
    expect(raised).toMatchObject({ alarm_code: EDGING.paused.code, alarm_catalog_version: EDGING.alarmCatalog, severity: SEVERITY.WARNING, active: true, caused_stop: false });
    expect(cleared).toMatchObject({ alarm_uuid: raised.alarm_uuid, active: false, triggered_ts: expect.any(String), cleared_ts: expect.any(String) });
    expect(keysOf(raised)).toEqual(specKeysOf(ALARM_OCCURRED));
    expect(keysOf(cleared)).toEqual(specKeysOf(ALARM_CLEARED));
    expect(rig.events(EDGE, PROCESS_END)[0]).toMatchObject({ outcome: PROCESS_OUTCOME.PASS });
  });

  it('faults under a CRITICAL alarm, ends the product FAILED, and takes the plate off the line', async () => {
    await open(fault(STATION_FAULT.FAULT));
    expect(rig.names(EDGE)).toEqual([PRODUCT_ENTRY_SCAN, PROCESS_JOB_CREATE_ACK, PROCESS_START, ALARM_OCCURRED, PROCESS_END, PRODUCT_EXIT, ALARM_CLEARED]);
    expect(rig.events(EDGE, ALARM_OCCURRED)[0]).toMatchObject({ alarm_code: EDGING.fault.code, severity: SEVERITY.CRITICAL, caused_stop: true });
    expect(rig.events(EDGE, PROCESS_END)[0]).toMatchObject({
      execution_status: EXECUTION_STATUS.FAILED, outcome: PROCESS_OUTCOME.PENDING, fail_reason_code: null, defect_catalog_version: null,
    });
    expect(rig.events(EDGE, PRODUCT_EXIT)[0]).toMatchObject({ departure_reason: DEPARTURE.MANUAL_REMOVAL });
  });

  it('tries an unreadable label, holds the plate under a WARNING, and reads it once the label is fixed', async () => {
    await open(fault(STATION_FAULT.SCAN_MISSED));
    const scans = rig.events(EDGE, PRODUCT_ENTRY_SCAN);
    const missed = Array.from({ length: SCAN_TRIES }, () => [SCAN_STATUS.NO_READ, null, null]);
    expect(scans.map((scan) => [scan.scan_status, scan.carrier_id, scan.scan_data])).toEqual([...missed, [SCAN_STATUS.READ, 'PL-7', 'PL-7']]);
    expect(rig.names(EDGE).slice(SCAN_TRIES, SCAN_TRIES + 3)).toEqual([ALARM_OCCURRED, PRODUCT_ENTRY_SCAN, ALARM_CLEARED]);
    expect(rig.events(EDGE, ALARM_OCCURRED)[0]).toMatchObject({ alarm_code: EDGING.unreadable.code, severity: SEVERITY.WARNING, caused_stop: false });
    expect(rig.events(EDGE, PROCESS_END)[0]).toMatchObject({ outcome: PROCESS_OUTCOME.PASS });
  });

  it('works covering as a covering: its own alarm, measure and the lots it used', async () => {
    await open(fault(STATION_FAULT.FAULT, { station: { rate: 100, kind: STATION_FAULT.FAULT, at: PROCESS.COVERING, route: 'redo' } }), UNIT, { process: PROCESS.COVERING, station: MOUNT });
    expect(rig.events(MOUNT, ALARM_OCCURRED)[0]).toMatchObject({ alarm_code: MOUNTING.fault.code, severity: SEVERITY.CRITICAL });
    expect(rig.events(MOUNT, PROCESS_END)[0]).toMatchObject({ execution_status: EXECUTION_STATUS.FAILED, consumed_lots: MOUNTING.consumed });
  });

  it('refuses the job as unable to read its recipe, and turns the plate away', async () => {
    await open(fault(STATION_FAULT.RECIPE_UNAVAILABLE));
    expect(rig.names(EDGE)).toEqual([PRODUCT_ENTRY_SCAN, PROCESS_JOB_CREATE_ACK, PRODUCT_EXIT]);
    expect(rig.events(EDGE, PROCESS_JOB_CREATE_ACK)[0]).toMatchObject({ result: ACK_RESULT.REJECTED, reason_code: REASON_CODE.RECIPE_UNAVAILABLE });
    expect(rig.events(EDGE, PRODUCT_EXIT)[0]).toMatchObject({ departure_reason: DEPARTURE.REJECTED_ENTRY });
  });

  it('aborts the job with no verdict, and lets the plate go round again', async () => {
    await open(fault(STATION_FAULT.ABORTED));
    expect(rig.events(EDGE, PROCESS_END)[0]).toMatchObject({ execution_status: EXECUTION_STATUS.ABORTED, outcome: PROCESS_OUTCOME.PENDING, fail_reason_code: null });
    expect(rig.events(EDGE, PRODUCT_EXIT)[0]).toMatchObject({ departure_reason: DEPARTURE.MANUAL_REMOVAL });
  });

  it('runs a plate clean on its second visit', async () => {
    await open(fault(STATION_FAULT.QUALITY_FAIL));
    rig.arrive(PROCESS.TRIMMING, 'PL-7', 'need-2', UNIT);
    await rig.settle();
    await rig.answer(EDGE);
    expect(rig.events(EDGE, PROCESS_END).map((end) => end.outcome)).toEqual([PROCESS_OUTCOME.FAIL, PROCESS_OUTCOME.PASS]);
  });

  it('runs clean past the trial\'s faulted tries, at another station, and for a unit no trial names', async () => {
    await open(fault(STATION_FAULT.QUALITY_FAIL), { unitId: 'A-1042-1', attempt: 2 });
    rig.arrive(PROCESS.TRIMMING, 'PL-8', 'need-2', { unitId: 'B-9-1', attempt: 1 });
    await rig.settle();
    await rig.answer(EDGE);
    expect(rig.events(EDGE, PROCESS_END).map((end) => end.outcome)).toEqual([PROCESS_OUTCOME.PASS, PROCESS_OUTCOME.PASS]);
    await rig.stop();
    await open(fault(STATION_FAULT.QUALITY_FAIL, { station: { rate: 100, kind: STATION_FAULT.QUALITY_FAIL, at: 'covering', route: 'back-one' } }));
    expect(rig.events(EDGE, PROCESS_END)[0]).toMatchObject({ outcome: PROCESS_OUTCOME.PASS });
  });
});
