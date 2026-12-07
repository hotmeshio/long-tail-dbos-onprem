import { Machines } from '@hotmeshio/long-tail';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { STATION_ALARM } from '../../../../mock/machines/station';
import { DEPARTURE_REASON, NO_OPEN_NEED, STATION_MESSAGE, STATION_STATUS } from '../../../../src/modules/constants';
import { spyOnLog } from '../../../helpers/log-spy';
import { jobAnswer, makeStationHarness, type StationHarness } from '../../../helpers/station-harness';

const { CHANNEL, LEVEL, OP, REPLY_STATUS } = Machines;
const { ENTRY_CALL, ENTRY_SCAN, JOB_CREATE, JOB_CREATE_ACK, PROCESS_START, PROCESS_END, PRODUCT_EXIT } = STATION_MESSAGE;
const EDGE = 'edge-01';
const MOUNT = 'mount-01';
const INSPECT = 'inspect-01';
const PLATE = 'PL-7';
const JOB = 'A-1042-edging';

let rig: StationHarness;

async function open(perMachine: Parameters<typeof makeStationHarness>[1] = {}): Promise<void> {
  rig = makeStationHarness({}, perMachine);
  await rig.start();
  rig.floor.enter(PLATE);
  await rig.settle();
}

beforeEach(() => { spyOnLog(); });

afterEach(async () => {
  await rig.settle();
  await rig.stop();
  vi.restoreAllMocks();
});

describe('MockStation', () => {
  it('reports the scan of a plate that arrives and waits for its answer', async () => {
    await open();
    expect(rig.reports(EDGE, ENTRY_SCAN)).toEqual([{ ref: expect.any(String), carrier_id: PLATE, scan_status: STATION_STATUS.READ }]);
    expect(rig.reported(EDGE)).toEqual([ENTRY_SCAN]);
  });

  it('works an accepted plate, reports each step, and passes it on without a reply', async () => {
    await open();
    const { ref } = rig.reports(EDGE, ENTRY_SCAN)[0];
    await rig.answer(EDGE);
    expect(rig.reported(EDGE)).toEqual([ENTRY_SCAN, JOB_CREATE_ACK, PROCESS_START, PROCESS_END, PRODUCT_EXIT]);
    const job = { ref, carrier_id: PLATE, process_job_id: JOB };
    expect(rig.reports(EDGE, JOB_CREATE_ACK)).toEqual([{ ...job, result: STATION_STATUS.ACCEPTED, reason_code: null }]);
    expect(rig.reports(EDGE, PROCESS_START)).toEqual([{ ...job, order_id: 'A-1042' }]);
    expect(rig.reports(EDGE, PROCESS_END)).toEqual([{
      ...job, order_id: 'A-1042', execution_status: STATION_STATUS.COMPLETED, outcome: STATION_STATUS.PASS, fail_reason_code: null,
    }]);
    expect(rig.reports(EDGE, PRODUCT_EXIT)).toEqual([{ ...job, order_id: 'A-1042', departure_reason: DEPARTURE_REASON.NORMAL_TRANSFER }]);
    expect(rig.replies(EDGE)).toEqual([]);
    expect(rig.reports(MOUNT, ENTRY_SCAN)).toEqual([expect.objectContaining({ carrier_id: PLATE })]);
    expect(rig.retained(EDGE, CHANNEL.SNAPSHOT)).toMatchObject({ cycles: 1 });
  });

  it('carries a plate down the whole line, and reports a job under the id it was sent', async () => {
    await open();
    for (const machineId of [EDGE, MOUNT]) await rig.answer(machineId);
    await rig.answer(INSPECT, { process_job_id: 'pj-090312' });
    expect(rig.reports(INSPECT, PROCESS_END)[0]).toMatchObject({ process_job_id: 'pj-090312' });
    expect(rig.reported(INSPECT)).toEqual([ENTRY_SCAN, JOB_CREATE_ACK, PROCESS_START, PROCESS_END, PRODUCT_EXIT]);
  });

  it('acknowledges a rejected plate with the reason, reports it taken off, and passes nothing on', async () => {
    await open();
    await rig.answer(EDGE, { status: STATION_STATUS.REJECTED, reason: NO_OPEN_NEED });
    expect(rig.reported(EDGE)).toEqual([ENTRY_SCAN, JOB_CREATE_ACK, PRODUCT_EXIT]);
    expect(rig.reports(EDGE, JOB_CREATE_ACK)[0]).toMatchObject({ result: STATION_STATUS.REJECTED, reason_code: NO_OPEN_NEED });
    expect(rig.reports(EDGE, PRODUCT_EXIT)[0]).toMatchObject({ carrier_id: PLATE, departure_reason: DEPARTURE_REASON.MANUAL_REMOVAL });
    expect(rig.reports(MOUNT, ENTRY_SCAN)).toEqual([]);
  });

  it('matches an answer with no ref by its carrier, and ignores one for a plate it does not hold', async () => {
    await open();
    rig.send(EDGE, JOB_CREATE, jobAnswer('A-1042', { carrier_id: 'PL-0' }));
    await rig.settle();
    expect(rig.reported(EDGE)).toEqual([ENTRY_SCAN]);
    rig.send(EDGE, JOB_CREATE, jobAnswer('A-1042', { carrier_id: PLATE }));
    await rig.settle();
    expect(rig.reported(EDGE)).toContain(PRODUCT_EXIT);
    expect(rig.replies(EDGE)).toEqual([]);
  });

  it('fails a listed order once, keeps the plate, and scans it again', async () => {
    await open({ [EDGE]: { failOrders: ['A-1042'] } });
    await rig.answer(EDGE);
    expect(rig.reports(EDGE, PROCESS_END)[0]).toMatchObject({ outcome: STATION_STATUS.FAIL, fail_reason_code: 'STATION-FAILED' });
    expect(rig.reported(EDGE)).toEqual([ENTRY_SCAN, JOB_CREATE_ACK, PROCESS_START, PROCESS_END, ENTRY_SCAN]);
    expect(rig.reports(MOUNT, ENTRY_SCAN)).toEqual([]);
    await rig.answer(EDGE);
    expect(rig.reports(EDGE, PROCESS_END)[1]).toMatchObject({ outcome: STATION_STATUS.PASS });
    expect(rig.reports(MOUNT, ENTRY_SCAN)).toHaveLength(1);
  });

  it('pauses on a listed order under a warning alarm, clears it, and finishes', async () => {
    await open({ [EDGE]: { pauseOrders: ['A-1042'] } });
    await rig.answer(EDGE);
    const [raised, cleared] = rig.alarms(EDGE, STATION_ALARM.PAUSED);
    expect(raised).toMatchObject({ alarmId: STATION_ALARM.PAUSED, level: LEVEL.WARNING, active: true });
    expect(cleared).toMatchObject({ active: false });
    expect(rig.reports(EDGE, PROCESS_END)[0]).toMatchObject({ outcome: STATION_STATUS.PASS });
    expect(rig.retained(EDGE, CHANNEL.SNAPSHOT)).toMatchObject({ alarms: [] });
  });

  it('faults on a listed order under a critical alarm, reports no end, and scans the plate again once clear', async () => {
    await open({ [EDGE]: { faultOrders: ['A-1042'] } });
    await rig.answer(EDGE);
    expect(rig.alarms(EDGE, STATION_ALARM.FAULT).map((body) => [body.level, body.active])).toEqual([[LEVEL.CRITICAL, true], [LEVEL.CRITICAL, false]]);
    expect(rig.reported(EDGE)).toEqual([ENTRY_SCAN, JOB_CREATE_ACK, PROCESS_START, ENTRY_SCAN]);
    await rig.answer(EDGE);
    expect(rig.reported(EDGE).slice(-3)).toEqual([PROCESS_START, PROCESS_END, PRODUCT_EXIT]);
  });

  it('takes a plate it is called to take, scans it, and works it down the line', async () => {
    await open();
    rig.send(MOUNT, ENTRY_CALL, { carrier_id: 'PL-9' });
    await rig.settle();
    expect(rig.replies(MOUNT)[0]).toMatchObject({ status: REPLY_STATUS.ACCEPTED });
    expect(rig.reports(MOUNT, ENTRY_SCAN)).toEqual([{ ref: expect.any(String), carrier_id: 'PL-9', scan_status: STATION_STATUS.READ }]);
    await rig.answer(MOUNT);
    expect(rig.reports(INSPECT, ENTRY_SCAN)).toEqual([expect.objectContaining({ carrier_id: 'PL-9' })]);
  });

  it('refuses a call that names no plate', async () => {
    await open();
    rig.send(MOUNT, ENTRY_CALL, {});
    await rig.settle();
    expect(rig.replies(MOUNT)[0]).toMatchObject({ status: REPLY_STATUS.REFUSED });
    expect(rig.reports(MOUNT, ENTRY_SCAN)).toEqual([]);
  });

  it('refuses a dispatch', async () => {
    await open();
    rig.send(EDGE, OP.DISPATCH, { jobId: 'J-1' });
    await rig.settle();
    expect(rig.replies(EDGE)[0]).toMatchObject({ status: REPLY_STATUS.REFUSED });
  });
});
