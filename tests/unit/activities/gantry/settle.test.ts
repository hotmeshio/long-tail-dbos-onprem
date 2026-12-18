import { beforeEach, describe, expect, it, vi } from 'vitest';

const nest = vi.hoisted(() => ({ keepInNest: vi.fn(), nestOf: vi.fn(), releaseFromNest: vi.fn(), replaceNest: vi.fn() }));
const escalations = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('../../../../src/activities/gantry/nest', () => nest);
vi.mock('../../../../src/config/workflow-bot', () => ({ workflowBotId: async () => 'bot' }));
vi.mock('@hotmeshio/long-tail', async (actual) => ({ ...(await actual<typeof import('@hotmeshio/long-tail')>()), createClient: () => ({ escalations }) }));

import { exitFromNest, nestFromUnload, settleNest, settleReported } from '../../../../src/activities/gantry/settle';
import { MESSAGE, NEST_CONTENT } from '../../../../src/fleets/spec/protocol';
import { ROLE } from '../../../../src/modules/constants';

const AT = { siteId: 'site-1', fleetId: 'gantry', machineId: 'gantry-01' };
const KEPT = { carrierId: 'PL-1', actionId: 'a-1', processJobId: 'twin-p1s-01-3-printing~U-1', unitId: 'U-1', printer: 'line-01-P01', unloadedAt: '2026-12-18T15:00:00.000Z' };
const message = (event: Record<string, unknown>) => ({ siteId: 'site-1', lineId: 'gantry', machineId: 'gantry-01', ref: 'r-1', event });

beforeEach(() => {
  for (const fn of [...Object.values(nest), escalations.create]) fn.mockReset();
  nest.nestOf.mockResolvedValue([KEPT]);
  nest.keepInNest.mockImplementation(async (_m: string, entry: unknown) => entry);
  escalations.create.mockResolvedValue({ status: 200, data: { id: 'row-1' } });
});

describe('settleNest', () => {
  it('asks a gantry that forgot its nest to take back the plates the site recorded, as a command row', async () => {
    const settled = await settleNest(AT, { state_known: false, nest: [] });
    expect(settled.restore).toHaveLength(1);
    const row = escalations.create.mock.calls[0][0];
    expect(row).toMatchObject({ role: ROLE.GANTRY, type: 'machine-command', description: 'gantry-01: restore the 1 plates in its nest' });
    expect(row.metadata).toMatchObject({ machineId: 'gantry-01', op: MESSAGE.RESTORE_GANTRY_STATE, args: { nest: settled.restore } });
    expect(nest.replaceNest).not.toHaveBeenCalled();
  });

  it("replaces the record with a gantry's word when it knows its nest", async () => {
    await settleNest(AT, { state_known: true, nest: [{ slot: 1, content: NEST_CONTENT.PRINTED, carrier_id: 'PL-1', action_id: 'a-1' }] });
    expect(nest.replaceNest).toHaveBeenCalledWith('gantry-01', [expect.objectContaining({ carrierId: 'PL-1', printer: 'line-01-P01' })]);
    expect(escalations.create).not.toHaveBeenCalled();
  });

  it('fails loud when the restore row is refused', async () => {
    escalations.create.mockResolvedValue({ status: 403, error: 'forbidden' });
    await expect(settleNest(AT, { state_known: false })).rejects.toThrow("restore gantry-01's nest: forbidden");
  });

  it('reads a state the gantry sent unasked from its message', async () => {
    await settleReported(message({ state_known: true, nest: [] }));
    expect(nest.replaceNest).toHaveBeenCalledWith('gantry-01', []);
  });
});

describe('the nest from the gantry messages', () => {
  it('keeps the plate an unload took off, named by its action, print, unit and printer', async () => {
    const kept = await nestFromUnload(message({
      carrier_id: 'PL-1', action_id: 'a-1', process_job_id: 'twin-p1s-01-3-printing~U-1', printer_location: 'line-01-P01', ts: '2026-12-18T15:00:00.000Z',
    }));
    expect(kept).toEqual(KEPT);
    expect(nest.keepInNest).toHaveBeenCalledWith('gantry-01', KEPT);
    expect(await nestFromUnload(message({ carrier_id: null }))).toBeNull();
  });

  it('lets the plate an exit names go, and ignores an exit with no plate', async () => {
    nest.releaseFromNest.mockResolvedValue({ released: true });
    expect(await exitFromNest(message({ carrier_id: 'PL-1' }))).toEqual({ released: true });
    expect(nest.releaseFromNest).toHaveBeenCalledWith('gantry-01', 'PL-1');
    expect(await exitFromNest(message({}))).toEqual({ released: false });
  });
});
