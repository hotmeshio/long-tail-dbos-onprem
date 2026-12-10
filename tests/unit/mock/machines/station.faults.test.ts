import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { STATION_ALARM } from '../../../../mock/machines/station';
import { ACK_RESULT, DEPARTURE, EXECUTION_STATUS, MESSAGE, PROCESS_OUTCOME, REASON_CODE, SCAN_STATUS, SEVERITY } from '../../../../src/fleets/spec';
import { PROCESS } from '../../../../src/modules/constants';
import { AREA, STATION_FAULT, type TrialProgram } from '../../../../src/trials';
import { keysOf, specKeysOf } from '../../../fixtures/spec-keys';
import { spyOnLog } from '../../../helpers/log-spy';
import { makeStationHarness, type StationHarness } from '../../../helpers/station-harness';
import { programsOf, striking } from '../../../helpers/trial-program';

const { PRODUCT_ENTRY_SCAN, PROCESS_JOB_CREATE_ACK, PROCESS_START, PROCESS_END, PRODUCT_EXIT, ALARM_OCCURRED, ALARM_CLEARED } = MESSAGE;
const EDGE = 'edge-01';
const MOUNT = 'mount-01';
const UNIT = { unitId: 'A-1042-1', attempt: 1 };

let rig: StationHarness;

/** One plate of a trial's unit at edging, scanned and answered. */
async function open(program: TrialProgram, unit = UNIT): Promise<void> {
  rig = makeStationHarness({ programs: programsOf(program) });
  await rig.start();
  rig.arrive(PROCESS.EDGING, 'PL-7', 'need-1', unit);
  await rig.settle();
  await rig.answer(EDGE);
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
    expect(end).toMatchObject({ outcome: PROCESS_OUTCOME.FAIL, fail_reason_code: 101 });
    expect(end.payload.edge_diameter_mm).toMatchObject({ in_spec: false });
    expect(rig.events(EDGE, PRODUCT_EXIT)[0]).toMatchObject({ departure_reason: DEPARTURE.MANUAL_REMOVAL, destination_station_id: null });
    expect(rig.events(MOUNT, PRODUCT_ENTRY_SCAN)).toEqual([]);
  });

  it('pauses under a WARNING alarm it clears, then finishes', async () => {
    await open(fault(STATION_FAULT.PAUSED));
    const [raised] = rig.events(EDGE, ALARM_OCCURRED);
    const [cleared] = rig.events(EDGE, ALARM_CLEARED);
    expect(raised).toMatchObject({ alarm_code: STATION_ALARM.PAUSED, severity: SEVERITY.WARNING, active: true, caused_stop: false });
    expect(cleared).toMatchObject({ alarm_uuid: raised.alarm_uuid, active: false, triggered_ts: expect.any(String), cleared_ts: expect.any(String) });
    expect(keysOf(raised)).toEqual(specKeysOf(ALARM_OCCURRED));
    expect(keysOf(cleared)).toEqual(specKeysOf(ALARM_CLEARED));
    expect(rig.events(EDGE, PROCESS_END)[0]).toMatchObject({ outcome: PROCESS_OUTCOME.PASS });
  });

  it('faults under a CRITICAL alarm, reports no end, and takes the plate off the line', async () => {
    await open(fault(STATION_FAULT.FAULT));
    expect(rig.names(EDGE)).toEqual([PRODUCT_ENTRY_SCAN, PROCESS_JOB_CREATE_ACK, PROCESS_START, ALARM_OCCURRED, ALARM_CLEARED, PRODUCT_EXIT]);
    expect(rig.events(EDGE, ALARM_OCCURRED)[0]).toMatchObject({ alarm_code: STATION_ALARM.FAULT, severity: SEVERITY.CRITICAL, caused_stop: true });
    expect(rig.events(EDGE, PRODUCT_EXIT)[0]).toMatchObject({ departure_reason: DEPARTURE.MANUAL_REMOVAL });
  });

  it('misses its first read, then reads the plate', async () => {
    await open(fault(STATION_FAULT.SCAN_MISSED));
    const scans = rig.events(EDGE, PRODUCT_ENTRY_SCAN);
    expect(scans.map((scan) => [scan.scan_status, scan.carrier_id])).toEqual([[SCAN_STATUS.NO_READ, null], [SCAN_STATUS.READ, 'PL-7']]);
    expect(rig.events(EDGE, PROCESS_END)[0]).toMatchObject({ outcome: PROCESS_OUTCOME.PASS });
  });

  it('refuses the job as unable to read its recipe, and turns the plate away', async () => {
    await open(fault(STATION_FAULT.RECIPE_UNAVAILABLE));
    expect(rig.names(EDGE)).toEqual([PRODUCT_ENTRY_SCAN, PROCESS_JOB_CREATE_ACK, PRODUCT_EXIT]);
    expect(rig.events(EDGE, PROCESS_JOB_CREATE_ACK)[0]).toMatchObject({ result: ACK_RESULT.REJECTED, reason_code: REASON_CODE.RECIPE_UNAVAILABLE });
    expect(rig.events(EDGE, PRODUCT_EXIT)[0]).toMatchObject({ departure_reason: DEPARTURE.REJECTED_ENTRY });
  });

  it('aborts the job with no verdict, and lets the plate go round again', async () => {
    await open(fault(STATION_FAULT.ABORTED));
    expect(rig.events(EDGE, PROCESS_END)[0]).toMatchObject({ execution_status: EXECUTION_STATUS.ABORTED, outcome: PROCESS_OUTCOME.PENDING, fail_reason_code: 0 });
    expect(rig.events(EDGE, PRODUCT_EXIT)[0]).toMatchObject({ departure_reason: DEPARTURE.MANUAL_REMOVAL });
  });

  it('runs a plate clean on its second visit', async () => {
    await open(fault(STATION_FAULT.QUALITY_FAIL));
    rig.arrive(PROCESS.EDGING, 'PL-7', 'need-2', UNIT);
    await rig.settle();
    await rig.answer(EDGE);
    expect(rig.events(EDGE, PROCESS_END).map((end) => end.outcome)).toEqual([PROCESS_OUTCOME.FAIL, PROCESS_OUTCOME.PASS]);
  });

  it('runs clean past the trial\'s faulted tries, at another station, and for a unit no trial names', async () => {
    await open(fault(STATION_FAULT.QUALITY_FAIL), { unitId: 'A-1042-1', attempt: 2 });
    rig.arrive(PROCESS.EDGING, 'PL-8', 'need-2', { unitId: 'B-9-1', attempt: 1 });
    await rig.settle();
    await rig.answer(EDGE);
    expect(rig.events(EDGE, PROCESS_END).map((end) => end.outcome)).toEqual([PROCESS_OUTCOME.PASS, PROCESS_OUTCOME.PASS]);
    await rig.stop();
    await open(fault(STATION_FAULT.QUALITY_FAIL, { station: { rate: 100, kind: STATION_FAULT.QUALITY_FAIL, at: 'mounting', route: 'back-one' } }));
    expect(rig.events(EDGE, PROCESS_END)[0]).toMatchObject({ outcome: PROCESS_OUTCOME.PASS });
  });
});
