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
vi.mock('@hotmeshio/long-tail', () => ({ api: {}, Machines: machines, createClient }));
vi.mock('../../../../src/config/workflow-bot', () => bot);
vi.mock('../../../../src/activities/escalations/needs', () => needs);

import { answerPlate, closePlateInPlace } from '../../../../src/activities/escalations/plates';
import { DEPARTURE, MESSAGE, PROCESSING_MODE } from '../../../../src/fleets/spec/protocol';
import { FLEET, OUTCOME, PROCESS, ROLE } from '../../../../src/modules/constants';

const FLEET_ACCOUNT = 'line-controller-site-1-edger';
const PLATE = 'PL-7';
const message = (event: Record<string, unknown>) => ({ siteId: 'site-1', lineId: FLEET.EDGER, machineId: 'edge-01', ref: 'scan-1', event: { carrier_id: PLATE, ...event } });
const NEED = { id: 'need-1', metadata: { orderId: 'A-1042', processJobId: 'pj-A-1042-3-edging' } };
const claims = (need: unknown) => escalations.claimByMetadata.mockResolvedValue(need ? { status: 200, data: { escalation: need } } : { status: 404 });

beforeEach(() => {
  for (const fn of [...Object.values(escalations), ...Object.values(needs)]) fn.mockReset();
  escalations.searchByFacets.mockResolvedValue({ status: 200, data: [] });
  needs.findNeed.mockResolvedValue('need-1');
  needs.noteNeedAs.mockResolvedValue(true);
  needs.needHasNote.mockResolvedValue(true);
  machines.listMachines.mockResolvedValue({ machines: [{ machineId: 'edge-01', fleetId: 'edger', address: 'EDG-01', process: PROCESS.EDGING, definition: { recipes: { 'REC-EDGE-STD': ['1'] } } }] });
  bot.workflowBotId.mockResolvedValue('workflow-bot-id');
  createClient.mockReturnValue({ escalations });
});

describe('answerPlate', () => {
  it('answers with the PROCESS job for the need the station claims, keeps the scan and the job on it, and writes no row', async () => {
    claims(NEED);
    const answered = await answerPlate(message({ message_name: MESSAGE.PRODUCT_ENTRY_SCAN }));
    expect(answered).toMatchObject({ job: { process_job_id: 'pj-A-1042-3-edging', processing_mode: PROCESSING_MODE.PROCESS } });
    expect(escalations.claimByMetadata).toHaveBeenCalledWith(expect.objectContaining({ value: PLATE, restrictRoles: [PROCESS.EDGING], assignee: FLEET_ACCOUNT }));
    expect(needs.noteNeedAs.mock.calls.map(([, , key]) => key)).toEqual(['edge-01:product_entry_scan', 'edge-01:process_job_create']);
    expect(escalations.accumulate).not.toHaveBeenCalled();
    expect(escalations.resolve).not.toHaveBeenCalled();
  });

  it('the same scan again claims the same need and comes to the same job', async () => {
    claims(NEED);
    const first = await answerPlate(message({ message_name: MESSAGE.PRODUCT_ENTRY_SCAN }));
    const second = await answerPlate(message({ message_name: MESSAGE.PRODUCT_ENTRY_SCAN }));
    expect(second).toEqual(first);
  });

  it('parks, with no BYPASS job, when the carrier has no need at the station yet', async () => {
    claims(null);
    escalations.searchByFacets.mockImplementation(async (q: { role: string }) => ({ status: 200, data: q.role === ROLE.MOUNTING ? [{ id: 'need-9', metadata: { orderId: 'A-1042' } }] : [] }));
    expect(await answerPlate(message({ message_name: MESSAGE.PRODUCT_ENTRY_SCAN }))).toEqual({ park: 'the carrier has no need at this station yet' });
    expect(needs.noteNeedAs).not.toHaveBeenCalled();
  });

  it('parks a plate at a station in station servicing, naming why', async () => {
    escalations.searchByFacets.mockImplementation(async (q: { role: string }) => ({ status: 200, data: q.role === ROLE.STATION_SERVICING ? [{ id: 'svc-1' }] : [] }));
    expect(await answerPlate(message({ message_name: MESSAGE.PRODUCT_ENTRY_SCAN }))).toEqual({ park: 'edge-01 is in station servicing' });
    expect(escalations.claimByMetadata).not.toHaveBeenCalled();
  });
});

describe('closePlateInPlace', () => {
  const exit = message({ message_name: MESSAGE.PRODUCT_EXIT, departure_reason: DEPARTURE.NORMAL_TRANSFER });

  it('keeps the report and settles the need when the report before it is kept', async () => {
    expect(await closePlateInPlace(exit)).toBe(true);
    expect(needs.needHasNote).toHaveBeenCalledTimes(1);
    expect(needs.noteNeedAs).toHaveBeenCalledWith(FLEET_ACCOUNT, 'need-1', 'edge-01:product_exit', expect.objectContaining({ machineId: 'edge-01' }));
    expect(needs.resolveNeedAs).toHaveBeenCalledWith(FLEET_ACCOUNT, 'need-1', expect.objectContaining({ outcome: OUTCOME.DONE }));
  });

  it('parks without waiting when the report before it is not kept yet, and writes nothing', async () => {
    needs.needHasNote.mockResolvedValue(false);
    const began = Date.now();
    expect(await closePlateInPlace(exit)).toBe(false);
    expect(Date.now() - began).toBeLessThan(150);
    expect(needs.noteNeedAs).not.toHaveBeenCalled();
    expect(needs.resolveNeedAs).not.toHaveBeenCalled();
  });

  it('records a report whose need has already ended, with nothing to keep', async () => {
    needs.findNeed.mockResolvedValue(null);
    expect(await closePlateInPlace(exit)).toBe(true);
    expect(needs.noteNeedAs).not.toHaveBeenCalled();
    expect(needs.resolveNeedAs).not.toHaveBeenCalled();
  });
});
