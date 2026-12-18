import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ACK_RESULT, DEPARTURE, MESSAGE, PROCESSING_MODE, PROCESS_OUTCOME, REASON_CODE } from '../../../../src/fleets/spec';
import { keysOf, specKeysOf } from '../../../fixtures/spec-keys';
import { PROCESS } from '../../../../src/modules/constants';
import { spyOnLog } from '../../../helpers/log-spy';
import { makeStationHarness, processJobFor, shareFile, type StationHarness } from '../../../helpers/station-harness';

const { PRODUCT_ENTRY_SCAN, PROCESS_JOB_CREATE_ACK, PROCESS_START, PROCESS_END, PRODUCT_EXIT } = MESSAGE;
const EDGE = 'edge-01';
const INSPECT = 'inspect-01';
const PLATE = 'PL-7';
const VISIT = [PRODUCT_ENTRY_SCAN, PROCESS_JOB_CREATE_ACK, PROCESS_START, PROCESS_END, PRODUCT_EXIT];
const prescription = shareFile('prescription.json', '{"pd":63}');

let rig: StationHarness;

async function open(files: Record<string, Buffer> = {}): Promise<void> {
  rig = makeStationHarness({}, {}, files);
  await rig.start();
  rig.arrive(PROCESS.EDGING, PLATE);
  await rig.settle();
}

beforeEach(() => { spyOnLog(); });

afterEach(async () => {
  await rig.settle();
  await rig.stop();
  vi.restoreAllMocks();
});

describe('MockStation', () => {
  it('scans a carrier that arrives and waits for its job', async () => {
    await open();
    const [scan] = rig.events(EDGE, PRODUCT_ENTRY_SCAN);
    expect(scan).toMatchObject({ station_id: EDGE, publisher_id: EDGE, carrier_id: PLATE, scan_data: PLATE, scan_status: 'READ', retry: 0 });
    expect(rig.names(EDGE)).toEqual([PRODUCT_ENTRY_SCAN]);
  });

  it('works a PROCESS job: ack, start, end and exit, each in the spec shape', async () => {
    await open();
    const job = await rig.answer(EDGE);
    expect(rig.names(EDGE)).toEqual(VISIT);
    for (const event of rig.events(EDGE)) expect(keysOf(event)).toEqual(specKeysOf(event.message_name));
    const [ack] = rig.events(EDGE, PROCESS_JOB_CREATE_ACK);
    expect(ack).toMatchObject({ result: ACK_RESULT.ACCEPTED, reason_code: null, responding_to_uuid: job.message_id, process_job_id: 'pj-A-1042-3-edging' });
    expect(rig.events(EDGE, PROCESS_START)[0]).toMatchObject({ product_id: 'A-1042', recipe_id: 'REC-EDGE-STD', recipe_version: '1' });
    const [end] = rig.events(EDGE, PROCESS_END);
    expect(end).toMatchObject({ outcome: PROCESS_OUTCOME.PASS, fail_reason_code: 0, defect_catalog_version: null, consumed_lots: [] });
    expect(end).not.toHaveProperty('product_state');
    expect(end.payload.trim_offset_mm).toMatchObject({ in_spec: true, unit: 'mm' });
    expect(rig.events(EDGE, PRODUCT_EXIT)[0]).toMatchObject({ departure_reason: DEPARTURE.NORMAL_TRANSFER, destination_station_id: INSPECT });
    expect(rig.events(INSPECT, PRODUCT_ENTRY_SCAN)).toEqual([]);
  });

  it('reads each file from the share and checks its hash before it acknowledges', async () => {
    await open({ [prescription.artifact.file_path]: prescription.content });
    const recipe = { recipe_id: 'REC-EDGE-STD', recipe_version: '1', artifacts: [prescription.artifact], process_parameters: {} };
    await rig.answer(EDGE, { recipe });
    expect(rig.events(EDGE, PROCESS_JOB_CREATE_ACK)[0]).toMatchObject({ result: ACK_RESULT.ACCEPTED, detail: 'Job saved; files verified' });
    expect(rig.names(EDGE)).toEqual(VISIT);
  });

  it('refuses a job whose file does not match its hash, and takes the carrier off the line', async () => {
    await open({ [prescription.artifact.file_path]: Buffer.from('changed') });
    const recipe = { recipe_id: 'REC-EDGE-STD', recipe_version: '1', artifacts: [prescription.artifact], process_parameters: {} };
    await rig.answer(EDGE, { recipe });
    expect(rig.names(EDGE)).toEqual([PRODUCT_ENTRY_SCAN, PROCESS_JOB_CREATE_ACK, PRODUCT_EXIT]);
    expect(rig.events(EDGE, PROCESS_JOB_CREATE_ACK)[0]).toMatchObject({ result: ACK_RESULT.REJECTED, reason_code: REASON_CODE.RECIPE_UNAVAILABLE });
    expect(rig.events(EDGE, PRODUCT_EXIT)[0]).toMatchObject({ departure_reason: DEPARTURE.REJECTED_ENTRY, destination_station_id: null });
    expect(rig.events(INSPECT, PRODUCT_ENTRY_SCAN)).toEqual([]);
  });

  it('passes a carrier on untouched under a BYPASS job', async () => {
    await open();
    const recipe = { recipe_id: null, recipe_version: null, artifacts: [], process_parameters: {} };
    await rig.answer(EDGE, { processing_mode: PROCESSING_MODE.BYPASS, recipe });
    expect(rig.names(EDGE)).toEqual([PRODUCT_ENTRY_SCAN, PROCESS_JOB_CREATE_ACK, PRODUCT_EXIT]);
    expect(rig.events(EDGE, PRODUCT_EXIT)[0]).toMatchObject({ departure_reason: DEPARTURE.BYPASS_TRANSFER, destination_station_id: INSPECT });
    expect(rig.events(INSPECT, PRODUCT_ENTRY_SCAN)).toEqual([]);
  });

  it('diverts a scrapped plate under a REJECT job where it has a reject area, and reports reject_complete', async () => {
    rig = makeStationHarness();
    await rig.start();
    rig.arrive(PROCESS.INSPECTING, PLATE);
    await rig.settle();
    const recipe = { recipe_id: null, recipe_version: null, artifacts: [], process_parameters: {} };
    const sent = await rig.answer(INSPECT, { processing_mode: PROCESSING_MODE.REJECT, recipe });
    expect(rig.names(INSPECT)).toEqual([PRODUCT_ENTRY_SCAN, PROCESS_JOB_CREATE_ACK, MESSAGE.REJECT_COMPLETE]);
    expect(rig.events(INSPECT, PROCESS_JOB_CREATE_ACK)[0]).toMatchObject({ result: ACK_RESULT.ACCEPTED, action_id: sent.action_id });
    const [done] = rig.events(INSPECT, MESSAGE.REJECT_COMPLETE);
    expect(keysOf(done)).toEqual(specKeysOf(MESSAGE.REJECT_COMPLETE));
    expect(done).toMatchObject({ action_id: sent.action_id, process_job_id: sent.process_job_id, carrier_id: PLATE, location_id: 'INSPECT-01-REJECT' });
  });

  it('bypasses a REJECT job where it has no reject area, so the next station decides', async () => {
    await open();
    const recipe = { recipe_id: null, recipe_version: null, artifacts: [], process_parameters: {} };
    await rig.answer(EDGE, { processing_mode: PROCESSING_MODE.REJECT, recipe });
    expect(rig.names(EDGE)).toEqual([PRODUCT_ENTRY_SCAN, PROCESS_JOB_CREATE_ACK, PRODUCT_EXIT]);
    expect(rig.events(EDGE, PRODUCT_EXIT)[0]).toMatchObject({ departure_reason: DEPARTURE.BYPASS_TRANSFER, destination_station_id: INSPECT });
  });

  it('takes a job sent again once, and ignores a job for a carrier it does not hold', async () => {
    await open();
    rig.sendJob(EDGE, processJobFor('PL-0'));
    await rig.settle();
    expect(rig.names(EDGE)).toEqual([PRODUCT_ENTRY_SCAN]);
    rig.sendJob(EDGE, processJobFor(PLATE), 'cmd-1');
    rig.sendJob(EDGE, processJobFor(PLATE), 'cmd-1', true);
    await rig.settle();
    expect(rig.names(EDGE)).toEqual(VISIT);
  });
});
