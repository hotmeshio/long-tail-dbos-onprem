import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { STATION_ALARM } from '../../../../mock/machines/station';
import { DEPARTURE, MESSAGE, PROCESS_OUTCOME, SEVERITY } from '../../../../src/fleets/spec';
import { PROCESS } from '../../../../src/modules/constants';
import { keysOf, specKeysOf } from '../../../fixtures/spec-keys';
import { spyOnLog } from '../../../helpers/log-spy';
import { makeStationHarness, type StationHarness } from '../../../helpers/station-harness';

const { PRODUCT_ENTRY_SCAN, PROCESS_JOB_CREATE_ACK, PROCESS_START, PROCESS_END, PRODUCT_EXIT, ALARM_OCCURRED, ALARM_CLEARED } = MESSAGE;
const EDGE = 'edge-01';
const MOUNT = 'mount-01';

let rig: StationHarness;

async function open(trouble: Record<string, string[]>): Promise<void> {
  rig = makeStationHarness({}, { [EDGE]: trouble });
  await rig.start();
  rig.arrive(PROCESS.EDGING, 'PL-7');
  await rig.settle();
  await rig.answer(EDGE);
}

beforeEach(() => { spyOnLog(); });

afterEach(async () => {
  await rig.settle();
  await rig.stop();
  vi.restoreAllMocks();
});

describe('MockStation faults', () => {
  it('fails a listed order with its defect code and takes the carrier off the line', async () => {
    await open({ failOrders: ['A-1042'] });
    expect(rig.names(EDGE)).toEqual([PRODUCT_ENTRY_SCAN, PROCESS_JOB_CREATE_ACK, PROCESS_START, PROCESS_END, PRODUCT_EXIT]);
    const [end] = rig.events(EDGE, PROCESS_END);
    expect(end).toMatchObject({ outcome: PROCESS_OUTCOME.FAIL, fail_reason_code: 101 });
    expect(end.payload.edge_diameter_mm).toMatchObject({ in_spec: false });
    expect(rig.events(EDGE, PRODUCT_EXIT)[0]).toMatchObject({ departure_reason: DEPARTURE.MANUAL_REMOVAL, destination_station_id: null });
    expect(rig.events(MOUNT, PRODUCT_ENTRY_SCAN)).toEqual([]);
  });

  it('pauses on a listed order under a WARNING alarm it clears, then finishes', async () => {
    await open({ pauseOrders: ['A-1042'] });
    const [raised] = rig.events(EDGE, ALARM_OCCURRED);
    const [cleared] = rig.events(EDGE, ALARM_CLEARED);
    expect(raised).toMatchObject({ alarm_code: STATION_ALARM.PAUSED, severity: SEVERITY.WARNING, active: true, caused_stop: false });
    expect(cleared).toMatchObject({ alarm_uuid: raised.alarm_uuid, active: false, triggered_ts: expect.any(String), cleared_ts: expect.any(String) });
    expect(keysOf(raised)).toEqual(specKeysOf(ALARM_OCCURRED));
    expect(keysOf(cleared)).toEqual(specKeysOf(ALARM_CLEARED));
    expect(rig.events(EDGE, PROCESS_END)[0]).toMatchObject({ outcome: PROCESS_OUTCOME.PASS });
  });

  it('faults on a listed order under a CRITICAL alarm, reports no end, and takes the carrier off the line', async () => {
    await open({ faultOrders: ['A-1042'] });
    expect(rig.names(EDGE)).toEqual([PRODUCT_ENTRY_SCAN, PROCESS_JOB_CREATE_ACK, PROCESS_START, ALARM_OCCURRED, ALARM_CLEARED, PRODUCT_EXIT]);
    expect(rig.events(EDGE, ALARM_OCCURRED)[0]).toMatchObject({ alarm_code: STATION_ALARM.FAULT, severity: SEVERITY.CRITICAL, caused_stop: true });
    expect(rig.events(EDGE, PRODUCT_EXIT)[0]).toMatchObject({ departure_reason: DEPARTURE.MANUAL_REMOVAL });
  });
});
