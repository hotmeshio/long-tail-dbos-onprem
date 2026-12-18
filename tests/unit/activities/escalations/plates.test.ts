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

import { admitPlate, bypassJob, processJob } from '../../../../src/activities/escalations/plates';
import { MESSAGE, PROCESSING_MODE } from '../../../../src/fleets/spec/protocol';
import { FLEET, PROCESS, ROLE } from '../../../../src/modules/constants';
import { stationJobs } from '../../../../src/activities/order/station-job';
import { stagedItem } from '../../../helpers/order-fixtures';

const STATION = { machineId: 'trim-01', process: PROCESS.TRIMMING, serialNumber: 'u-1', fleetAccount: 'acct', recipe: { id: 'REC-TRIM-STD', version: '1' }, rejectArea: false };
const JOB = stationJobs('esc-1', stagedItem(), { host: 'site-1', name: 'manufacturing' })[PROCESS.TRIMMING];
/** Search answers by queue: the station is in no servicing, and the carrier's need waits in covering. */
const answerSearch = (rows: unknown[], station: unknown[] = []) => escalations.searchByFacets.mockImplementation(async (query: { role: string }) => (
  { status: 200, data: query.role === ROLE.STATION_SERVICING ? station : query.role === ROLE.COVERING ? rows : [] }
));

const scan = { rowId: 'row-1', siteId: 'site-1', lineId: FLEET.TRIMMER, machineId: 'trim-01', event: { message_name: MESSAGE.PRODUCT_ENTRY_SCAN, message_id: 'f00dcafe-0000-4000-8000-000000000001', carrier_id: 'PL-7' } };

describe('processJob', () => {
  it('runs the station\'s recipe on the order\'s files and settings, under the need\'s job id', () => {
    const job = processJob(STATION, 'PL-7', { id: 'need-1', metadata: { orderId: 'A-1042', processJobId: 'pj-A-1042-3-trimming', job: JOB } });
    expect(job).toEqual({
      process_job_id: 'pj-A-1042-3-trimming',
      process_type: 'trimming',
      recipe: { recipe_id: 'REC-TRIM-STD', recipe_version: '1', artifacts: JOB.artifacts, process_parameters: JOB.recipeParameters },
      processing_mode: PROCESSING_MODE.PROCESS,
      units: [{ product_id: 'A-1042', work_order_id: 'esc-1', carrier_id: 'PL-7', nest_id: 'nest-01', process_parameters: JOB.unitParameters }],
    });
  });
});

describe('bypassJob', () => {
  it('keeps the recipe fields with null ids and empty files and settings', () => {
    const job = bypassJob(STATION, 'PL-7', 'f00dcafe-0000', { orderId: 'A-1042', workOrderId: 'esc-1' });
    expect(job).toMatchObject({
      process_job_id: 'pj-bypass-f00dcafe',
      processing_mode: PROCESSING_MODE.BYPASS,
      recipe: { recipe_id: null, recipe_version: null, artifacts: [], process_parameters: {} },
      units: [{ product_id: 'A-1042', work_order_id: 'esc-1', carrier_id: 'PL-7', nest_id: 'nest-01', process_parameters: {} }],
    });
  });
});

describe('admitPlate', () => {
  beforeEach(() => {
    for (const fn of [...Object.values(escalations), ...Object.values(needs)]) fn.mockReset();
    escalations.accumulate.mockResolvedValue({ status: 200 });
    machines.listMachines.mockResolvedValue({ machines: [{ machineId: 'trim-01', fleetId: 'trimmer', address: 'u-1', process: PROCESS.TRIMMING, definition: { recipes: { 'REC-TRIM-STD': ['1'] } } }] });
    bot.workflowBotId.mockResolvedValue('workflow-bot-id');
    createClient.mockReturnValue({ escalations });
  });

  it('sends a BYPASS job for a carrier with no need at the station, naming the order it rides with', async () => {
    escalations.claimByMetadata.mockResolvedValue({ status: 404 });
    answerSearch([{ id: 'need-9', metadata: { orderId: 'A-1042', job: JOB } }]);
    expect(await admitPlate(scan)).toEqual({ accepted: false });
    const [{ payload }] = escalations.accumulate.mock.calls.map(([call]) => call);
    expect(payload).toMatchObject({ op: MESSAGE.PROCESS_JOB_CREATE, args: { processing_mode: PROCESSING_MODE.BYPASS, units: [{ product_id: 'A-1042', work_order_id: 'esc-1' }] } });
    expect(needs.noteNeedAs).not.toHaveBeenCalled();
  });

  it('sends nothing for a carrier no order knows, and closes the scan: the station holds the plate for a person', async () => {
    escalations.claimByMetadata.mockResolvedValue({ status: 404 });
    escalations.resolve.mockResolvedValue({ status: 200 });
    answerSearch([]);
    expect(await admitPlate(scan)).toEqual({ accepted: false, held: true });
    expect(escalations.accumulate).not.toHaveBeenCalled();
    expect(escalations.resolve).toHaveBeenCalledWith({ id: 'row-1', resolverPayload: { held: true, reason: 'PL-7 rides with no order' } });
  });

  it('sends nothing to a station in station servicing, and closes the scan: the plate waits on the conveyor', async () => {
    answerSearch([], [{ id: 'svc-1' }]);
    escalations.resolve.mockResolvedValue({ status: 200 });
    expect(await admitPlate(scan)).toEqual({ accepted: false, held: true });
    expect(escalations.claimByMetadata).not.toHaveBeenCalled();
    expect(escalations.accumulate).not.toHaveBeenCalled();
    expect(escalations.resolve).toHaveBeenCalledWith({ id: 'row-1', resolverPayload: { held: true, reason: 'trim-01 is in station servicing' } });
  });
});
