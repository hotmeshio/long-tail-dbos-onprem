import { beforeEach, describe, expect, it, vi } from 'vitest';

const escalations = vi.hoisted(() => ({ claimByMetadata: vi.fn(), accumulate: vi.fn(), searchByFacets: vi.fn(), resolve: vi.fn() }));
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

import { admitPlate, rejectJob } from '../../../../src/activities/escalations/plates';
import { MESSAGE, PROCESSING_MODE } from '../../../../src/fleets/spec/protocol';
import { ESCALATION_STATUS, FLEET, ORDER_STEP, PROCESS, ROLE } from '../../../../src/modules/constants';

const STATION = { machineId: 'inspect-01', process: PROCESS.INSPECTING, serialNumber: 'u-3', fleetAccount: 'acct', recipe: { id: 'REC-INSPECT-STD', version: '1' }, rejectArea: true };
const scan = { rowId: 'row-1', siteId: 'site-1', lineId: FLEET.INSPECTOR, machineId: 'inspect-01', event: { message_name: MESSAGE.PRODUCT_ENTRY_SCAN, message_id: 'f00dcafe-0000-4000-8000-000000000001', carrier_id: 'PL-7' } };
const REVIEW = { id: 'rev-1', metadata: { orderId: 'A-1042', carrierId: 'PL-7' }, resolver_payload: { next: ORDER_STEP.PRINTING } };

/** The station's definition, with or without a reject area. */
const station = (rejectArea: boolean) => ({
  machines: [{ machineId: 'inspect-01', fleetId: FLEET.INSPECTOR, address: 'u-3', process: PROCESS.INSPECTING, definition: { recipes: { 'REC-INSPECT-STD': ['1'] }, attributes: rejectArea ? { rejectArea: true } : {} } }],
});
/** Search answers: a resolved review that chose printing again names the plate, and nothing else waits for it. */
const reviewed = (rows: unknown[]) => escalations.searchByFacets.mockImplementation(async (query: { role: string; status?: string }) => (
  { status: 200, data: query.role === ROLE.AUTOMATED_REVIEWING && query.status === ESCALATION_STATUS.RESOLVED ? rows : [] }
));
const answered = () => escalations.accumulate.mock.calls.map(([call]) => call.payload.args);

beforeEach(() => {
  for (const fn of [...Object.values(escalations), ...Object.values(needs)]) fn.mockReset();
  escalations.accumulate.mockResolvedValue({ status: 200 });
  escalations.claimByMetadata.mockResolvedValue({ status: 404 });
  escalations.resolve.mockResolvedValue({ status: 200 });
  bot.workflowBotId.mockResolvedValue('workflow-bot-id');
  createClient.mockReturnValue({ escalations });
});

describe('rejectJob', () => {
  it('asks the station to divert the plate: REJECT, no recipe, the order named', () => {
    expect(rejectJob(STATION, 'PL-7', 'f00dcafe-0000', { orderId: 'A-1042' })).toMatchObject({
      process_job_id: 'pj-reject-f00dcafe',
      processing_mode: PROCESSING_MODE.REJECT,
      recipe: { recipe_id: null, recipe_version: null, artifacts: [], process_parameters: {} },
      units: [{ product_id: 'A-1042', carrier_id: 'PL-7', process_parameters: {} }],
    });
  });
});

describe('admitPlate, a scrapped plate', () => {
  it('sends REJECT to a station with a reject area when the reviewer printed the unit again', async () => {
    machines.listMachines.mockResolvedValue(station(true));
    reviewed([REVIEW]);
    expect(await admitPlate(scan)).toEqual({ accepted: false });
    expect(answered()).toEqual([expect.objectContaining({ processing_mode: PROCESSING_MODE.REJECT, units: [expect.objectContaining({ product_id: 'A-1042', carrier_id: 'PL-7' })] })]);
  });

  it('bypasses at a station with no reject area, so the next station decides again (CR-15)', async () => {
    machines.listMachines.mockResolvedValue(station(false));
    reviewed([REVIEW]);
    await admitPlate(scan);
    expect(answered()).toEqual([expect.objectContaining({ processing_mode: PROCESSING_MODE.BYPASS })]);
  });

  it('holds a plate whose review chose anything but printing again', async () => {
    machines.listMachines.mockResolvedValue(station(true));
    reviewed([{ ...REVIEW, resolver_payload: { next: ORDER_STEP.EDGING } }]);
    expect(await admitPlate(scan)).toEqual({ accepted: false, held: true });
    expect(escalations.accumulate).not.toHaveBeenCalled();
  });
});
