import { beforeEach, describe, expect, it, vi } from 'vitest';

const escalations = vi.hoisted(() => ({ resolve: vi.fn(), claimByMetadata: vi.fn(), accumulate: vi.fn(), searchByFacets: vi.fn() }));
const createClient = vi.hoisted(() => vi.fn());
const machines = vi.hoisted(() => ({
  MAX_MACHINE_PAGE: 500,
  listMachines: vi.fn(),
  controllerName: (siteId: string, lineId: string) => `line-controller-${siteId}-${lineId}`,
  answerItem: (args: Record<string, unknown>, op?: string) => ({ itemKey: 'answer', payload: { args, op } }),
}));
const needs = vi.hoisted(() => ({ findNeed: vi.fn(), needHasNote: vi.fn(), noteNeedAs: vi.fn(), releaseNeedAs: vi.fn(), resolveNeedAs: vi.fn() }));
const bot = vi.hoisted(() => ({ workflowBotId: vi.fn() }));
const glue = vi.hoisted(() => ({ loadedLots: vi.fn() }));
vi.mock('@hotmeshio/long-tail', () => ({ api: {}, Machines: machines, createClient }));
vi.mock('../../../../src/config/workflow-bot', () => bot);
vi.mock('../../../../src/activities/escalations/needs', () => needs);
vi.mock('../../../../src/activities/materials/glue', () => glue);

import { admitPlate, closePlate, notePlate } from '../../../../src/activities/escalations/plates';
import { ACK_RESULT, DEPARTURE, EXECUTION_STATUS, MESSAGE, PROCESS_OUTCOME } from '../../../../src/fleets/spec/protocol';
import { FLEET, OUTCOME, PROCESS } from '../../../../src/modules/constants';

const STATION_MESSAGE = { ENTRY_SCAN: MESSAGE.PRODUCT_ENTRY_SCAN, JOB_CREATE_ACK: MESSAGE.PROCESS_JOB_CREATE_ACK, PROCESS_START: MESSAGE.PROCESS_START, PROCESS_END: MESSAGE.PROCESS_END, PRODUCT_EXIT: MESSAGE.PRODUCT_EXIT };

const FLEET_ACCOUNT = 'line-controller-site-1-trimmer';
const PLATE = 'PL-7';
const message = (event: Record<string, unknown>) => ({ rowId: 'row-1', siteId: 'site-1', lineId: FLEET.TRIMMER, machineId: 'trim-01', event: { carrier_id: PLATE, ...event } });
const report = (name: string, event: Record<string, unknown> = {}) => message({ message_name: name, ...event });
const done = { outcome: OUTCOME.DONE, carrierId: PLATE, serialNumber: 'EDG-01' };

describe('plate reports', () => {
  beforeEach(() => {
    for (const fn of [...Object.values(escalations), ...Object.values(needs)]) fn.mockReset();
    escalations.resolve.mockResolvedValue({ status: 200 });
    escalations.accumulate.mockResolvedValue({ status: 200 });
    escalations.searchByFacets.mockResolvedValue({ status: 200, data: [] });
    needs.findNeed.mockResolvedValue('need-1');
    needs.noteNeedAs.mockResolvedValue(true);
    needs.needHasNote.mockResolvedValue(true);
    machines.listMachines.mockResolvedValue({ machines: [{ machineId: 'trim-01', fleetId: 'trimmer', address: 'EDG-01', process: PROCESS.TRIMMING, definition: { recipes: { 'REC-TRIM-STD': ['1'] } } }] });
    bot.workflowBotId.mockResolvedValue('workflow-bot-id');
    createClient.mockReturnValue({ escalations });
    glue.loadedLots.mockResolvedValue([]);
  });

  it('keeps the glue in the station\'s bays on the end, so each insole names the batch it was glued from', async () => {
    const lot = { bay: 'G1', linerId: 'L17', materialId: 'GLUE', lotNumber: 'B4', validUntil: '2026-12-18T16:00:00.000Z', loadedAt: '2026-12-17T16:00:01.000Z' };
    glue.loadedLots.mockResolvedValue([lot]);
    await closePlate(report(STATION_MESSAGE.PROCESS_END, { execution_status: EXECUTION_STATUS.COMPLETED, outcome: PROCESS_OUTCOME.PASS, consumed_lots: [] }));
    expect(glue.loadedLots).toHaveBeenCalledWith('trim-01');
    expect(needs.noteNeedAs).toHaveBeenCalledWith(FLEET_ACCOUNT, 'need-1', 'trim-01:process_end', expect.objectContaining({ glue_lots: [lot] }));
  });

  it('claims the parked need on a scan, keeps the scan and the job on it, then answers', async () => {
    escalations.claimByMetadata.mockResolvedValue({ status: 200, data: { escalation: { id: 'need-1', metadata: { orderId: 'A-1042', processJobId: 'pj-A-1042-3-trimming' } } } });
    expect(await admitPlate(report(STATION_MESSAGE.ENTRY_SCAN, { ref: 'scan-1' }))).toEqual({ accepted: true, needId: 'need-1' });
    expect(escalations.claimByMetadata).toHaveBeenCalledWith(expect.objectContaining({ key: 'carrierId', value: PLATE, restrictRoles: [PROCESS.TRIMMING], assignee: FLEET_ACCOUNT }));
    expect(needs.noteNeedAs.mock.calls.map(([, , key]) => key)).toEqual(['trim-01:product_entry_scan', 'trim-01:process_job_create']);
    expect(needs.noteNeedAs.mock.calls[1][3]).toMatchObject({ machineId: 'trim-01', processing_mode: 'PROCESS', process_job_id: 'pj-A-1042-3-trimming', process_type: 'trimming' });
    expect(escalations.accumulate).toHaveBeenCalledWith(expect.objectContaining({ id: 'row-1', itemKey: 'answer' }));
  });

  it('keeps nothing when a scanned plate has no parked need', async () => {
    escalations.claimByMetadata.mockResolvedValue({ status: 404 });
    expect(await admitPlate(report(STATION_MESSAGE.ENTRY_SCAN), false)).toEqual({ accepted: false });
    expect(needs.noteNeedAs).not.toHaveBeenCalled();
  });

  it('keeps a start on the need and closes its notice row', async () => {
    expect(await notePlate(report(STATION_MESSAGE.PROCESS_START))).toEqual({ needId: 'need-1', noted: true });
    expect(needs.noteNeedAs).toHaveBeenCalledWith(FLEET_ACCOUNT, 'need-1', 'trim-01:process_start', expect.objectContaining({ machineId: 'trim-01', carrier_id: PLATE }));
    expect(escalations.resolve).toHaveBeenCalledWith({ id: 'row-1', resolverPayload: { needId: 'need-1', noted: true } });
  });

  it('notes nothing for a plate with no need', async () => {
    needs.findNeed.mockResolvedValue(null);
    expect(await notePlate(report(STATION_MESSAGE.JOB_CREATE_ACK))).toEqual({ needId: null, noted: false });
  });

  it('keeps a pass on the need and waits for the plate to exit', async () => {
    expect(await closePlate(report(STATION_MESSAGE.PROCESS_END, { outcome: PROCESS_OUTCOME.PASS }))).toEqual({ needId: 'need-1', outcome: 'noted' });
    expect(needs.noteNeedAs).toHaveBeenCalledWith(FLEET_ACCOUNT, 'need-1', 'trim-01:process_end', expect.anything());
    expect(needs.resolveNeedAs).not.toHaveBeenCalled();
  });

  it('resolves the need as done when the plate exits down the line', async () => {
    expect(await closePlate(report(STATION_MESSAGE.PRODUCT_EXIT, { departure_reason: DEPARTURE.NORMAL_TRANSFER }))).toEqual({ needId: 'need-1', outcome: OUTCOME.DONE });
    expect(needs.noteNeedAs).toHaveBeenCalledWith(FLEET_ACCOUNT, 'need-1', 'trim-01:product_exit', expect.anything());
    expect(needs.resolveNeedAs).toHaveBeenCalledWith(FLEET_ACCOUNT, 'need-1', done);
  });

  it('resolves the need as failed on a fail, with the reason', async () => {
    await closePlate(report(STATION_MESSAGE.PROCESS_END, { outcome: PROCESS_OUTCOME.FAIL, fail_reason_code: 'chipped-edge' }));
    expect(needs.resolveNeedAs).toHaveBeenCalledWith(FLEET_ACCOUNT, 'need-1', { outcome: OUTCOME.FAILED, code: 'chipped-edge', serialNumber: 'EDG-01' });
  });

  it('resolves the need on a pass a person sends, which names no report', async () => {
    expect(await closePlate(message({ outcome: PROCESS_OUTCOME.PASS }))).toEqual({ needId: 'need-1', outcome: OUTCOME.DONE });
    expect(needs.noteNeedAs).not.toHaveBeenCalled();
  });

  it('resolves the need as failed on a refused job, with the reason code', async () => {
    await closePlate(report(STATION_MESSAGE.JOB_CREATE_ACK, { result: ACK_RESULT.REJECTED, reason_code: 'RECIPE_UNAVAILABLE' }));
    expect(needs.resolveNeedAs).toHaveBeenCalledWith(FLEET_ACCOUNT, 'need-1', { outcome: OUTCOME.FAILED, code: 'RECIPE_UNAVAILABLE', serialNumber: 'EDG-01' });
  });

  it('resolves the need as failed when a fault stops the product before its end', async () => {
    await closePlate(report(STATION_MESSAGE.PROCESS_END, { execution_status: EXECUTION_STATUS.FAILED, outcome: PROCESS_OUTCOME.PENDING, fail_reason_code: null }));
    expect(needs.resolveNeedAs).toHaveBeenCalledWith(FLEET_ACCOUNT, 'need-1', { outcome: OUTCOME.FAILED, code: 'station-fault', serialNumber: 'EDG-01' });
  });

  it('gives the need back when a carrier is taken off by hand', async () => {
    await closePlate(report(STATION_MESSAGE.PRODUCT_EXIT, { departure_reason: DEPARTURE.MANUAL_REMOVAL }));
    expect(needs.releaseNeedAs.mock.calls).toEqual([[FLEET_ACCOUNT, 'need-1']]);
  });

  it('finds a report\'s need by its job id before its carrier', async () => {
    await notePlate(report(STATION_MESSAGE.JOB_CREATE_ACK, { carrier_id: null, process_job_id: 'pj-A-1042-3-trimming' }));
    expect(needs.findNeed).toHaveBeenCalledWith(PROCESS.TRIMMING, { processJobId: 'pj-A-1042-3-trimming' });
  });

  it('closes the notice row with no need when the plate has none', async () => {
    needs.findNeed.mockResolvedValue(null);
    expect(await closePlate(report(STATION_MESSAGE.PRODUCT_EXIT))).toEqual({ needId: null, outcome: 'none' });
    expect(escalations.resolve).toHaveBeenCalledWith({ id: 'row-1', resolverPayload: { needId: null, outcome: 'none' } });
  });
  it('keeps a start a person sends only once the job is kept', async () => {
    needs.needHasNote.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await notePlate(report(STATION_MESSAGE.PROCESS_START));
    expect(needs.needHasNote.mock.calls).toEqual([['need-1', 'trim-01:process_job_create'], ['need-1', 'trim-01:process_job_create']]);
  });

  it('keeps an end only once the job is kept, as the start and ack stay on the line', async () => {
    needs.needHasNote.mockResolvedValue(true);
    await closePlate(report(STATION_MESSAGE.PROCESS_END, { outcome: PROCESS_OUTCOME.PASS }));
    expect(needs.needHasNote.mock.calls[0]).toEqual(['need-1', 'trim-01:process_job_create']);
  });

  it('keeps an exit only once its end is kept, so the need reads in the order the station spoke', async () => {
    const order: string[] = [];
    needs.needHasNote.mockImplementationOnce(async () => { order.push('checked'); return false; })
      .mockImplementationOnce(async () => { order.push('checked'); return true; });
    needs.noteNeedAs.mockImplementation(async (_account: string, _id: string, key: string) => { order.push(key); return true; });
    await closePlate(report(STATION_MESSAGE.PRODUCT_EXIT, { departure_reason: DEPARTURE.NORMAL_TRANSFER }));
    expect(order).toEqual(['checked', 'checked', 'trim-01:product_exit']);
    expect(needs.needHasNote).toHaveBeenCalledWith('need-1', 'trim-01:process_end');
  });
});
