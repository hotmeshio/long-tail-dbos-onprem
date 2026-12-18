import { beforeEach, describe, expect, it, vi } from 'vitest';

const nest = vi.hoisted(() => ({ keepInNest: vi.fn(), nestOf: vi.fn(), releaseFromNest: vi.fn(), replaceNest: vi.fn() }));
const escalations = vi.hoisted(() => ({ create: vi.fn() }));
const needs = vi.hoisted(() => ({ findNeedRow: vi.fn(), resolveNeedAs: vi.fn() }));
vi.mock('../../../../src/activities/gantry/nest', () => nest);
vi.mock('../../../../src/activities/escalations/needs', () => needs);
vi.mock('../../../../src/config/workflow-bot', () => ({ workflowBotId: async () => 'bot' }));
vi.mock('@hotmeshio/long-tail', async (actual) => ({ ...(await actual<typeof import('@hotmeshio/long-tail')>()), createClient: () => ({ escalations }) }));

import { exitFromNest, finishHarvest, nestFromUnload, settleNest, settleReported } from '../../../../src/activities/gantry/settle';
import { MESSAGE, NEST_CONTENT } from '../../../../src/fleets/spec/protocol';
import { ROLE } from '../../../../src/modules/constants';

const AT = { siteId: 'site-1', fleetId: 'gantry', machineId: 'gantry-01' };
const KEPT = { carrierId: 'PL-1', actionId: 'a-1', processJobId: 'twin-p1s-01-3-printing~U-1', unitId: 'U-1', printer: 'line-01-P01', unloadedAt: '2026-12-18T15:00:00.000Z' };
const message = (event: Record<string, unknown>) => ({ siteId: 'site-1', lineId: 'gantry', machineId: 'gantry-01', ref: 'r-1', event });

beforeEach(() => {
  for (const fn of [...Object.values(nest), ...Object.values(needs), escalations.create]) fn.mockReset();
  needs.findNeedRow.mockResolvedValue(null);
  needs.resolveNeedAs.mockResolvedValue(true);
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

  it('closes the harvest of a plate the gantry no longer holds: it left while no one listened', async () => {
    needs.findNeedRow.mockResolvedValue({ id: 'n-1', metadata: { placedCarrierId: 'PL-NEW', gantry: 'gantry-01' } });
    const settled = await settleNest(AT, { state_known: true, nest: [] });
    expect(settled.exited).toEqual(['PL-1']);
    expect(needs.resolveNeedAs).toHaveBeenCalledWith('line-controller-site-1-gantry', 'n-1', expect.objectContaining({ outcome: 'done', pickedCarrierId: 'PL-1' }));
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

  it('lets the plate an exit names go and finishes its harvest, and ignores an exit with no plate', async () => {
    nest.releaseFromNest.mockResolvedValue({ released: true });
    needs.findNeedRow.mockResolvedValue({ id: 'n-1', metadata: { placedCarrierId: 'PL-NEW', gantry: 'gantry-01' } });
    expect(await exitFromNest(message({ carrier_id: 'PL-1' }))).toEqual({ released: true, harvested: true });
    expect(nest.releaseFromNest).toHaveBeenCalledWith('gantry-01', 'PL-1');
    expect(await exitFromNest(message({}))).toEqual({ released: false, harvested: false });
  });
});

describe('finishHarvest', () => {
  it("resolves the harvest held for the plate as the gantry, with the plate it seated, so the printer wakes", async () => {
    needs.findNeedRow.mockResolvedValue({ id: 'n-1', metadata: { placedCarrierId: 'PL-NEW', gantry: 'gantry-01' } });
    expect(await finishHarvest(AT, 'PL-1')).toBe(true);
    expect(needs.findNeedRow).toHaveBeenCalledWith('harvesting', { pickedCarrierId: 'PL-1' });
    expect(needs.resolveNeedAs).toHaveBeenCalledWith('line-controller-site-1-gantry', 'n-1', { outcome: 'done', carrierId: 'PL-NEW', pickedCarrierId: 'PL-1', gantry: 'gantry-01' });
  });

  it('does nothing when no harvest waits on the plate, as when its exit comes again', async () => {
    expect(await finishHarvest(AT, 'PL-9')).toBe(false);
    expect(needs.resolveNeedAs).not.toHaveBeenCalled();
  });
});
