import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ACK_RESULT, DEPARTURE, MESSAGE, PROCESSING_MODE, PROCESS_OUTCOME, REASON_CODE } from '../../../../src/fleets/spec';
import { keysOf, specKeysOf } from '../../../fixtures/spec-keys';
import { PROCESS } from '../../../../src/modules/constants';
import { spyOnLog } from '../../../helpers/log-spy';
import { makeStationHarness, processJobFor, shareFile, type StationHarness } from '../../../helpers/station-harness';

const { PRODUCT_ENTRY_SCAN, PROCESS_JOB_CREATE_ACK, PROCESS_START, PROCESS_END, PRODUCT_EXIT } = MESSAGE;
const TRIM = 'trim-01';
const PLATE = 'PL-7';
const VISIT = [PRODUCT_ENTRY_SCAN, PROCESS_JOB_CREATE_ACK, PROCESS_START, PROCESS_END, PRODUCT_EXIT];
const prescription = shareFile('prescription.json', '{"pd":63}');

let rig: StationHarness;

async function open(files: Record<string, Buffer> = {}): Promise<void> {
  rig = makeStationHarness({}, {}, files);
  await rig.start();
  rig.arrive(PROCESS.TRIMMING, PLATE);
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
    const [scan] = rig.events(TRIM, PRODUCT_ENTRY_SCAN);
    expect(scan).toMatchObject({ station_id: TRIM, publisher_id: TRIM, carrier_id: PLATE, scan_data: PLATE, scan_status: 'READ', retry: 0 });
    expect(rig.names(TRIM)).toEqual([PRODUCT_ENTRY_SCAN]);
  });

  it('works a PROCESS job: ack, start, end and exit, each in the spec shape', async () => {
    await open();
    const job = await rig.answer(TRIM);
    expect(rig.names(TRIM)).toEqual(VISIT);
    for (const event of rig.events(TRIM)) expect(keysOf(event)).toEqual(specKeysOf(event.message_name));
    const [ack] = rig.events(TRIM, PROCESS_JOB_CREATE_ACK);
    expect(ack).toMatchObject({ result: ACK_RESULT.ACCEPTED, reason_code: null, responding_to_uuid: job.message_id, process_job_id: 'pj-A-1042-3-trimming' });
    expect(rig.events(TRIM, PROCESS_START)[0]).toMatchObject({ product_id: 'A-1042', recipe_id: 'REC-TRIM-STD', recipe_version: '1' });
    const [end] = rig.events(TRIM, PROCESS_END);
    expect(end).toMatchObject({ outcome: PROCESS_OUTCOME.PASS, fail_reason_code: 0, defect_catalog_version: null, consumed_lots: [] });
    expect(end).not.toHaveProperty('product_state');
    expect(end.payload.trim_offset_mm).toMatchObject({ in_spec: true, unit: 'mm' });
    // Trimming is the last station: the plate leaves the line for final inspection
    expect(rig.events(TRIM, PRODUCT_EXIT)[0]).toMatchObject({ departure_reason: DEPARTURE.NORMAL_TRANSFER, destination_station_id: null });
  });

  it('reads each file from the share and checks its hash before it acknowledges', async () => {
    await open({ [prescription.artifact.file_path]: prescription.content });
    const recipe = { recipe_id: 'REC-TRIM-STD', recipe_version: '1', artifacts: [prescription.artifact], process_parameters: {} };
    await rig.answer(TRIM, { recipe });
    expect(rig.events(TRIM, PROCESS_JOB_CREATE_ACK)[0]).toMatchObject({ result: ACK_RESULT.ACCEPTED, detail: 'Job saved; files verified' });
    expect(rig.names(TRIM)).toEqual(VISIT);
  });

  it('refuses a job whose file does not match its hash, and takes the carrier off the line', async () => {
    await open({ [prescription.artifact.file_path]: Buffer.from('changed') });
    const recipe = { recipe_id: 'REC-TRIM-STD', recipe_version: '1', artifacts: [prescription.artifact], process_parameters: {} };
    await rig.answer(TRIM, { recipe });
    expect(rig.names(TRIM)).toEqual([PRODUCT_ENTRY_SCAN, PROCESS_JOB_CREATE_ACK, PRODUCT_EXIT]);
    expect(rig.events(TRIM, PROCESS_JOB_CREATE_ACK)[0]).toMatchObject({ result: ACK_RESULT.REJECTED, reason_code: REASON_CODE.RECIPE_UNAVAILABLE });
    expect(rig.events(TRIM, PRODUCT_EXIT)[0]).toMatchObject({ departure_reason: DEPARTURE.REJECTED_ENTRY, destination_station_id: null });
  });

  it('passes a carrier on untouched under a BYPASS job', async () => {
    await open();
    const recipe = { recipe_id: null, recipe_version: null, artifacts: [], process_parameters: {} };
    await rig.answer(TRIM, { processing_mode: PROCESSING_MODE.BYPASS, recipe });
    expect(rig.names(TRIM)).toEqual([PRODUCT_ENTRY_SCAN, PROCESS_JOB_CREATE_ACK, PRODUCT_EXIT]);
    expect(rig.events(TRIM, PRODUCT_EXIT)[0]).toMatchObject({ departure_reason: DEPARTURE.BYPASS_TRANSFER, destination_station_id: null });
  });

  it('diverts a scrapped plate under a REJECT job where it has a reject area, and reports reject_complete', async () => {
    rig = makeStationHarness({ rejectAreas: [TRIM] });
    await rig.start();
    rig.arrive(PROCESS.TRIMMING, PLATE);
    await rig.settle();
    const recipe = { recipe_id: null, recipe_version: null, artifacts: [], process_parameters: {} };
    const sent = await rig.answer(TRIM, { processing_mode: PROCESSING_MODE.REJECT, recipe });
    expect(rig.names(TRIM)).toEqual([PRODUCT_ENTRY_SCAN, PROCESS_JOB_CREATE_ACK, MESSAGE.REJECT_COMPLETE]);
    expect(rig.events(TRIM, PROCESS_JOB_CREATE_ACK)[0]).toMatchObject({ result: ACK_RESULT.ACCEPTED, action_id: sent.action_id });
    const [done] = rig.events(TRIM, MESSAGE.REJECT_COMPLETE);
    expect(keysOf(done)).toEqual(specKeysOf(MESSAGE.REJECT_COMPLETE));
    expect(done).toMatchObject({ action_id: sent.action_id, process_job_id: sent.process_job_id, carrier_id: PLATE, location_id: 'TRIM-01-REJECT' });
  });

  it('bypasses a REJECT job where it has no reject area, so the next station decides', async () => {
    await open();
    const recipe = { recipe_id: null, recipe_version: null, artifacts: [], process_parameters: {} };
    await rig.answer(TRIM, { processing_mode: PROCESSING_MODE.REJECT, recipe });
    expect(rig.names(TRIM)).toEqual([PRODUCT_ENTRY_SCAN, PROCESS_JOB_CREATE_ACK, PRODUCT_EXIT]);
    expect(rig.events(TRIM, PRODUCT_EXIT)[0]).toMatchObject({ departure_reason: DEPARTURE.BYPASS_TRANSFER, destination_station_id: null });
  });

  it('takes a job sent again once, and ignores a job for a carrier it does not hold', async () => {
    await open();
    rig.sendJob(TRIM, processJobFor('PL-0'));
    await rig.settle();
    expect(rig.names(TRIM)).toEqual([PRODUCT_ENTRY_SCAN]);
    rig.sendJob(TRIM, processJobFor(PLATE), 'cmd-1');
    rig.sendJob(TRIM, processJobFor(PLATE), 'cmd-1', true);
    await rig.settle();
    expect(rig.names(TRIM)).toEqual(VISIT);
  });
});
