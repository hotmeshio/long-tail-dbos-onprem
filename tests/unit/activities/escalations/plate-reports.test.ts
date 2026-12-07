import { beforeEach, describe, expect, it, vi } from 'vitest';

const escalations = vi.hoisted(() => ({ resolve: vi.fn(), claimByMetadata: vi.fn(), accumulate: vi.fn() }));
const createClient = vi.hoisted(() => vi.fn());
const machines = vi.hoisted(() => ({
  MAX_MACHINE_PAGE: 500,
  listMachines: vi.fn(),
  controllerName: (siteId: string, lineId: string) => `line-controller-${siteId}-${lineId}`,
  answerItem: (args: Record<string, unknown>, op?: string) => ({ itemKey: 'answer', payload: { args, op } }),
}));
const needs = vi.hoisted(() => ({ findNeed: vi.fn(), needHasNote: vi.fn(), noteNeedAs: vi.fn(), releaseNeedOf: vi.fn(), resolveNeedAs: vi.fn() }));
const bot = vi.hoisted(() => ({ workflowBotId: vi.fn() }));
vi.mock('@hotmeshio/long-tail', () => ({ api: {}, Machines: machines, createClient }));
vi.mock('../../../../src/config/workflow-bot', () => bot);
vi.mock('../../../../src/activities/escalations/needs', () => needs);

import { admitPlate, closePlate, notePlate } from '../../../../src/activities/escalations/plates';
import { DEPARTURE_REASON, FLEET, OUTCOME, PROCESS, STATION_MESSAGE, STATION_STATUS } from '../../../../src/modules/constants';

const FLEET_ACCOUNT = 'line-controller-site-1-stations';
const PLATE = 'PL-7';
const message = (event: Record<string, unknown>) => ({ rowId: 'row-1', siteId: 'site-1', lineId: FLEET.STATIONS, machineId: 'edge-01', event: { carrier_id: PLATE, ...event } });
const report = (name: string, event: Record<string, unknown> = {}) => message({ message_name: name, ...event });
const done = { outcome: OUTCOME.DONE, plateSerial: PLATE, serialNumber: 'EDG-01' };

describe('plate reports', () => {
  beforeEach(() => {
    for (const fn of [...Object.values(escalations), ...Object.values(needs)]) fn.mockReset();
    escalations.resolve.mockResolvedValue({ status: 200 });
    escalations.accumulate.mockResolvedValue({ status: 200 });
    needs.findNeed.mockResolvedValue('need-1');
    needs.noteNeedAs.mockResolvedValue(true);
    needs.needHasNote.mockResolvedValue(true);
    machines.listMachines.mockResolvedValue({ machines: [{ machineId: 'edge-01', address: 'EDG-01', process: PROCESS.EDGING }] });
    bot.workflowBotId.mockResolvedValue('workflow-bot-id');
    createClient.mockReturnValue({ escalations });
  });

  it('claims the parked need on a scan, keeps the scan and the job on it, then answers', async () => {
    escalations.claimByMetadata.mockResolvedValue({ status: 200, data: { escalation: { id: 'need-1', metadata: { orderId: 'A-1042', jobFiles: [] } } } });
    expect(await admitPlate(report(STATION_MESSAGE.ENTRY_SCAN, { ref: 'scan-1' }))).toEqual({ accepted: true, needId: 'need-1' });
    expect(escalations.claimByMetadata).toHaveBeenCalledWith(expect.objectContaining({ key: 'plateSerial', value: PLATE, restrictRoles: [PROCESS.EDGING], assignee: FLEET_ACCOUNT }));
    expect(needs.noteNeedAs.mock.calls.map(([, , key]) => key)).toEqual(['edge-01:product_entry_scan', 'edge-01:process_job_create']);
    expect(needs.noteNeedAs.mock.calls[1][3]).toMatchObject({ machineId: 'edge-01', status: STATION_STATUS.ACCEPTED, process_job_id: 'A-1042-edging' });
    expect(escalations.accumulate).toHaveBeenCalledWith(expect.objectContaining({ id: 'row-1', itemKey: 'answer' }));
  });

  it('keeps nothing when a scanned plate has no parked need', async () => {
    escalations.claimByMetadata.mockResolvedValue({ status: 404 });
    expect(await admitPlate(report(STATION_MESSAGE.ENTRY_SCAN), false)).toEqual({ accepted: false });
    expect(needs.noteNeedAs).not.toHaveBeenCalled();
  });

  it('keeps a start on the need and closes its notice row', async () => {
    expect(await notePlate(report(STATION_MESSAGE.PROCESS_START))).toEqual({ needId: 'need-1', noted: true });
    expect(needs.noteNeedAs).toHaveBeenCalledWith(FLEET_ACCOUNT, 'need-1', 'edge-01:process_start', expect.objectContaining({ machineId: 'edge-01', carrier_id: PLATE }));
    expect(escalations.resolve).toHaveBeenCalledWith({ id: 'row-1', resolverPayload: { needId: 'need-1', noted: true } });
  });

  it('notes nothing for a plate with no need', async () => {
    needs.findNeed.mockResolvedValue(null);
    expect(await notePlate(report(STATION_MESSAGE.JOB_CREATE_ACK))).toEqual({ needId: null, noted: false });
  });

  it('keeps a pass on the need and waits for the plate to exit', async () => {
    expect(await closePlate(report(STATION_MESSAGE.PROCESS_END, { outcome: STATION_STATUS.PASS }))).toEqual({ needId: 'need-1', outcome: 'noted' });
    expect(needs.noteNeedAs).toHaveBeenCalledWith(FLEET_ACCOUNT, 'need-1', 'edge-01:process_end', expect.anything());
    expect(needs.resolveNeedAs).not.toHaveBeenCalled();
  });

  it('resolves the need as done when the plate exits down the line', async () => {
    expect(await closePlate(report(STATION_MESSAGE.PRODUCT_EXIT, { departure_reason: DEPARTURE_REASON.NORMAL_TRANSFER }))).toEqual({ needId: 'need-1', outcome: OUTCOME.DONE });
    expect(needs.noteNeedAs).toHaveBeenCalledWith(FLEET_ACCOUNT, 'need-1', 'edge-01:product_exit', expect.anything());
    expect(needs.resolveNeedAs).toHaveBeenCalledWith(FLEET_ACCOUNT, 'need-1', done);
  });

  it('resolves the need as failed on a fail, with the reason', async () => {
    await closePlate(report(STATION_MESSAGE.PROCESS_END, { outcome: STATION_STATUS.FAIL, fail_reason_code: 'chipped-edge' }));
    expect(needs.resolveNeedAs).toHaveBeenCalledWith(FLEET_ACCOUNT, 'need-1', { outcome: OUTCOME.FAILED, code: 'chipped-edge', serialNumber: 'EDG-01' });
  });

  it('resolves the need on a pass a person sends, which names no report', async () => {
    expect(await closePlate(message({ outcome: STATION_STATUS.PASS }))).toEqual({ needId: 'need-1', outcome: OUTCOME.DONE });
    expect(needs.noteNeedAs).not.toHaveBeenCalled();
  });

  it('gives the need back on a refused job or a plate taken off', async () => {
    await closePlate(report(STATION_MESSAGE.JOB_CREATE_ACK, { result: STATION_STATUS.REJECTED }));
    await closePlate(report(STATION_MESSAGE.PRODUCT_EXIT, { departure_reason: DEPARTURE_REASON.MANUAL_REMOVAL }));
    expect(needs.releaseNeedOf.mock.calls).toEqual([['need-1'], ['need-1']]);
  });

  it('closes the notice row with no need when the plate has none', async () => {
    needs.findNeed.mockResolvedValue(null);
    expect(await closePlate(report(STATION_MESSAGE.PRODUCT_EXIT))).toEqual({ needId: null, outcome: 'none' });
    expect(escalations.resolve).toHaveBeenCalledWith({ id: 'row-1', resolverPayload: { needId: null, outcome: 'none' } });
  });
  it('keeps a start only once the ack is kept', async () => {
    needs.needHasNote.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await notePlate(report(STATION_MESSAGE.PROCESS_START));
    expect(needs.needHasNote.mock.calls).toEqual([['need-1', 'edge-01:process_job_create_ack'], ['need-1', 'edge-01:process_job_create_ack']]);
  });

  it('keeps an exit only once its end is kept, so the need reads in the order the station spoke', async () => {
    const order: string[] = [];
    needs.needHasNote.mockImplementationOnce(async () => { order.push('checked'); return false; })
      .mockImplementationOnce(async () => { order.push('checked'); return true; });
    needs.noteNeedAs.mockImplementation(async (_account: string, _id: string, key: string) => { order.push(key); return true; });
    await closePlate(report(STATION_MESSAGE.PRODUCT_EXIT, { departure_reason: DEPARTURE_REASON.NORMAL_TRANSFER }));
    expect(order).toEqual(['checked', 'checked', 'edge-01:product_exit']);
    expect(needs.needHasNote).toHaveBeenCalledWith('need-1', 'edge-01:process_end');
  });
});
