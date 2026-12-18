import { beforeEach, describe, expect, it, vi } from 'vitest';

const escalations = vi.hoisted(() => ({ searchByFacets: vi.fn(), cancel: vi.fn(), resolve: vi.fn(), release: vi.fn(), accumulate: vi.fn(), getItems: vi.fn() }));
const createClient = vi.hoisted(() => vi.fn());
const bots = vi.hoisted(() => ({ listBots: vi.fn() }));
const bot = vi.hoisted(() => ({ workflowBotId: vi.fn() }));
vi.mock('@hotmeshio/long-tail', () => ({ api: { botAccounts: bots }, createClient }));
vi.mock('../../../../src/config/workflow-bot', () => bot);

import { cancelNeedOf, findNeed, loseNeedsOf, needHasNote, noteNeedAs, releaseNeedAs, resolveNeedAs } from '../../../../src/activities/escalations/needs';
import { ESCALATION_STATUS, OUTCOME, ROLE } from '../../../../src/modules/constants';

const WORKFLOW_BOT = 'workflow-bot-id';
const QUEUES = [ROLE.PRINTING, ROLE.TRIMMING];
const found = (...ids: string[]) => ({ status: 200, data: { escalations: ids.map((id) => ({ id })) } });

describe('needs', () => {
  beforeEach(() => {
    for (const fn of Object.values(escalations)) fn.mockReset();
    bots.listBots.mockReset();
    bots.listBots.mockResolvedValue({ status: 200, data: { bots: [{ id: 'printer-bot-id', external_id: 'bot-prn-001' }] } });
    bot.workflowBotId.mockReset();
    bot.workflowBotId.mockResolvedValue(WORKFLOW_BOT);
    createClient.mockReset();
    createClient.mockReturnValue({ escalations });
  });

  const pendingOn = (role: string) => ({ role, status: ESCALATION_STATUS.PENDING, facets: { unitId: 'A-1042-1' }, limit: 1 });

  it('cancels the pending need a unit has on one of the roles', async () => {
    escalations.searchByFacets.mockResolvedValueOnce(found()).mockResolvedValueOnce(found('need-1'));
    escalations.cancel.mockResolvedValue({ status: 200, data: { cancelled: true } });
    expect(await cancelNeedOf('A-1042-1', QUEUES)).toBe(true);
    expect(escalations.searchByFacets.mock.calls.map(([query]) => query)).toEqual(QUEUES.map(pendingOn));
    expect(escalations.cancel).toHaveBeenCalledWith({ id: 'need-1' });
  });

  it('stops looking once it finds the need', async () => {
    escalations.searchByFacets.mockResolvedValue(found('need-1'));
    escalations.cancel.mockResolvedValue({ status: 200, data: { cancelled: true } });
    await cancelNeedOf('A-1042-1', QUEUES);
    expect(escalations.searchByFacets).toHaveBeenCalledTimes(1);
  });

  it('cancels nothing for a unit with no pending need', async () => {
    escalations.searchByFacets.mockResolvedValue(found());
    expect(await cancelNeedOf('A-1042-1', QUEUES)).toBe(false);
    expect(escalations.cancel).not.toHaveBeenCalled();
  });

  it('reports a need that ended before the cancel', async () => {
    escalations.searchByFacets.mockResolvedValue(found('need-1'));
    escalations.cancel.mockResolvedValue({ status: 409, error: 'already terminal' });
    expect(await cancelNeedOf('A-1042-1', QUEUES)).toBe(false);
  });

  it('throws when the needs cannot be searched', async () => {
    escalations.searchByFacets.mockResolvedValue({ status: 500, error: 'down' });
    await expect(cancelNeedOf('A-1042-1', QUEUES)).rejects.toThrow('search needs: down');
    await expect(findNeed(ROLE.TRIMMING, { orderId: 'A-1042' })).rejects.toThrow('search needs: down');
  });

  it('finds the pending need on a role by its facets', async () => {
    escalations.searchByFacets.mockResolvedValue(found('need-2'));
    expect(await findNeed(ROLE.TRIMMING, { orderId: 'A-1042' })).toBe('need-2');
    escalations.searchByFacets.mockResolvedValue(found());
    expect(await findNeed(ROLE.TRIMMING, { orderId: 'A-1042' })).toBeNull();
  });

  it('resolves a need as the machine that served it', async () => {
    escalations.resolve.mockResolvedValue({ status: 200 });
    expect(await resolveNeedAs('bot-prn-001', 'need-1', { outcome: OUTCOME.DONE })).toBe(true);
    expect(escalations.resolve).toHaveBeenCalledWith({ id: 'need-1', resolverPayload: { outcome: OUTCOME.DONE } });
    escalations.resolve.mockResolvedValue({ status: 409 });
    expect(await resolveNeedAs('bot-prn-001', 'need-1', { outcome: OUTCOME.DONE })).toBe(false);
  });

  it('gives a claimed need back to its queue as the fleet that holds it', async () => {
    escalations.release.mockResolvedValue({ status: 200 });
    expect(await releaseNeedAs('bot-prn-001', 'need-1')).toBe(true);
    expect(escalations.release).toHaveBeenCalledWith({ id: 'need-1', quiet: true });
    escalations.release.mockResolvedValue({ status: 409 });
    expect(await releaseNeedAs('bot-prn-001', 'need-1')).toBe(false);
  });

  it('ends every need a faulted machine holds as lost', async () => {
    escalations.searchByFacets.mockResolvedValue(found('need-1', 'need-2'));
    escalations.resolve.mockResolvedValueOnce({ status: 200 }).mockResolvedValueOnce({ status: 409 });
    expect(await loseNeedsOf(ROLE.PRINTING, 'PRN-001', 'bot-prn-001', 'door-open')).toBe(1);
    expect(escalations.resolve).toHaveBeenCalledWith({ id: 'need-1', resolverPayload: { outcome: OUTCOME.LOST, code: 'door-open' } });
  });
  it('keeps a message on a need as the fleet that holds it, stamped with the time', async () => {
    escalations.accumulate.mockResolvedValue({ status: 200, data: {} });
    expect(await noteNeedAs('bot-prn-001', 'need-1', 'trim-01:process_start', { carrier_id: 'PL-1' })).toBe(true);
    expect(escalations.accumulate).toHaveBeenCalledWith({
      id: 'need-1', itemKey: 'trim-01:process_start', payload: { carrier_id: 'PL-1', at: expect.any(String) },
    });
  });

  it('says false when a need takes no notes or has ended', async () => {
    escalations.accumulate.mockResolvedValue({ status: 409, error: 'Escalation not available for accumulation' });
    expect(await noteNeedAs('bot-prn-001', 'need-1', 'trim-01:product_exit', {})).toBe(false);
  });
  it('looks a fleet\'s account up once', async () => {
    bots.listBots.mockResolvedValue({ status: 200, data: { bots: [{ id: 'trimmer-bot-id', external_id: 'bot-trimmer' }] } });
    escalations.release.mockResolvedValue({ status: 200 });
    await releaseNeedAs('bot-trimmer', 'need-1');
    await releaseNeedAs('bot-trimmer', 'need-2');
    expect(bots.listBots).toHaveBeenCalledTimes(1);
    expect(createClient).toHaveBeenCalledWith({ auth: { userId: 'trimmer-bot-id' } });
  });

  it('looks again for a fleet account it has not found, acting as the workflow bot meanwhile', async () => {
    bots.listBots.mockResolvedValue({ status: 200, data: { bots: [] } });
    escalations.release.mockResolvedValue({ status: 200 });
    await releaseNeedAs('bot-coverer', 'need-1');
    bots.listBots.mockResolvedValue({ status: 200, data: { bots: [{ id: 'coverer-bot-id', external_id: 'bot-coverer' }] } });
    await releaseNeedAs('bot-coverer', 'need-1');
    expect(bots.listBots).toHaveBeenCalledTimes(2);
    expect(bot.workflowBotId).toHaveBeenCalledTimes(1);
    expect(createClient).toHaveBeenCalledWith({ auth: { userId: 'coverer-bot-id' } });
  });

  it('tells whether a need keeps a message under a key', async () => {
    escalations.getItems.mockResolvedValue({ status: 200, data: { items: [{ itemKey: 'trim-01:process_end' }] } });
    expect(await needHasNote('need-1', 'trim-01:process_end')).toBe(true);
    expect(await needHasNote('need-1', 'trim-01:product_exit')).toBe(false);
    expect(escalations.getItems).toHaveBeenCalledWith({ id: 'need-1' });
    escalations.getItems.mockResolvedValue({ status: 404 });
    expect(await needHasNote('need-1', 'trim-01:process_end')).toBe(false);
  });
});
