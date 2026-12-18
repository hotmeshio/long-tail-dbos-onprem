import { beforeEach, describe, expect, it, vi } from 'vitest';

const escalations = vi.hoisted(() => ({ searchByFacets: vi.fn(), claim: vi.fn() }));
const createClient = vi.hoisted(() => vi.fn());
const bots = vi.hoisted(() => ({ listBots: vi.fn() }));
const bot = vi.hoisted(() => ({ workflowBotId: vi.fn() }));
vi.mock('@hotmeshio/long-tail', () => ({ api: { botAccounts: bots }, createClient }));
vi.mock('../../../../src/config/workflow-bot', () => bot);

import { findNeedRow, holdNeedAs } from '../../../../src/activities/escalations/needs';
import { ESCALATION_STATUS, ROLE } from '../../../../src/modules/constants';

const GANTRY = 'line-controller-site-1-gantry';

describe('a need the gantry holds while its plate is in the nest', () => {
  beforeEach(() => {
    for (const fn of Object.values(escalations)) fn.mockReset();
    bots.listBots.mockReset();
    bots.listBots.mockResolvedValue({ status: 200, data: { bots: [{ id: 'gantry-bot-id', external_id: GANTRY }] } });
    bot.workflowBotId.mockReset();
    bot.workflowBotId.mockResolvedValue('workflow-bot-id');
    createClient.mockReset();
    createClient.mockReturnValue({ escalations });
  });

  it('extends the hold as the fleet that holds it, adding its facets in the same claim', async () => {
    escalations.claim.mockResolvedValue({ status: 200, data: { isExtension: true } });
    expect(await holdNeedAs(GANTRY, 'n-1', 1440, { inNest: true, pickedCarrierId: 'PL-1' })).toBe(true);
    expect(createClient).toHaveBeenCalledWith({ auth: { userId: 'gantry-bot-id' } });
    expect(escalations.claim).toHaveBeenCalledWith({ id: 'n-1', durationMinutes: 1440, metadata: { inNest: true, pickedCarrierId: 'PL-1' } });
  });

  it('says so when the need ended or another account holds it', async () => {
    escalations.claim.mockResolvedValue({ status: 409, error: 'Escalation not available for claim' });
    expect(await holdNeedAs(GANTRY, 'n-1', 1440, {})).toBe(false);
  });

  it('finds the pending need that carries a facet, with its facets', async () => {
    escalations.searchByFacets.mockResolvedValue({ status: 200, data: { escalations: [{ id: 'n-1', metadata: { placedCarrierId: 'PL-NEW' } }] } });
    expect(await findNeedRow(ROLE.HARVESTING, { pickedCarrierId: 'PL-1' })).toEqual({ id: 'n-1', metadata: { placedCarrierId: 'PL-NEW' } });
    expect(escalations.searchByFacets).toHaveBeenCalledWith({ role: ROLE.HARVESTING, status: ESCALATION_STATUS.PENDING, facets: { pickedCarrierId: 'PL-1' }, limit: 1 });
    escalations.searchByFacets.mockResolvedValue({ status: 200, data: { escalations: [] } });
    expect(await findNeedRow(ROLE.HARVESTING, { pickedCarrierId: 'PL-9' })).toBeNull();
  });
});
