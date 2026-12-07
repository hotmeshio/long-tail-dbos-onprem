import { beforeEach, describe, expect, it, vi } from 'vitest';

const users = vi.hoisted(() => ({ listUsers: vi.fn(), deleteUser: vi.fn(), removeUserRole: vi.fn() }));
const botAccounts = vi.hoisted(() => ({ deleteBot: vi.fn() }));
vi.mock('@hotmeshio/long-tail', () => ({ api: { users, botAccounts } }));

import { accountRegistry } from '../../../../src/config/registries/account-registry';

const PAGE = 100;
const BOT = { id: 'b1', externalId: 'line-controller-site-1-print-1', bot: true, roles: ['printer-fleet'] };
const PERSON = { id: 'u1', externalId: 'fay-fitter', bot: false, roles: ['fitter'] };

describe('accountRegistry', () => {
  beforeEach(() => {
    for (const call of [...Object.values(users), ...Object.values(botAccounts)]) call.mockReset();
  });

  it('lists accounts with the roles each holds', async () => {
    users.listUsers.mockResolvedValue({ status: 200, data: { users: [
      { id: 'b1', external_id: BOT.externalId, account_type: 'bot', roles: [{ role: 'printer-fleet', type: 'member' }] },
      { id: 'u1', external_id: 'fay-fitter', account_type: 'user', roles: [{ role: 'fitter', type: 'member' }] },
      { id: 'u2', external_id: null, account_type: 'user' },
    ] } });
    expect(await accountRegistry.listAccounts()).toEqual([BOT, PERSON]);
    expect(users.listUsers).toHaveBeenCalledWith({ limit: PAGE, offset: 0 });
  });

  it('reads every page', async () => {
    const full = Array.from({ length: PAGE }, (_, n) => ({ id: `u${n}`, external_id: `person-${n}`, account_type: 'user', roles: [] }));
    users.listUsers
      .mockResolvedValueOnce({ status: 200, data: { users: full } })
      .mockResolvedValueOnce({ status: 200, data: { users: [{ id: 'last', external_id: 'last', account_type: 'user' }] } });
    expect(await accountRegistry.listAccounts()).toHaveLength(PAGE + 1);
    expect(users.listUsers).toHaveBeenLastCalledWith({ limit: PAGE, offset: PAGE });
  });

  it('throws when the accounts cannot be listed', async () => {
    users.listUsers.mockResolvedValue({ status: 500, error: 'pool closed' });
    await expect(accountRegistry.listAccounts()).rejects.toThrow('list accounts: pool closed');
  });

  it('removes a bot as a bot and a person as a person', async () => {
    botAccounts.deleteBot.mockResolvedValue({ status: 200 });
    users.deleteUser.mockResolvedValue({ status: 200 });
    await accountRegistry.removeAccount(BOT);
    await accountRegistry.removeAccount(PERSON);
    expect(botAccounts.deleteBot).toHaveBeenCalledWith({ id: 'b1' });
    expect(users.deleteUser).toHaveBeenCalledWith({ id: 'u1' });
  });

  it('accepts an account another start removed first', async () => {
    botAccounts.deleteBot.mockResolvedValue({ status: 404, error: 'Bot not found' });
    await expect(accountRegistry.removeAccount(BOT)).resolves.toBeUndefined();
  });

  it('throws when an account cannot be removed', async () => {
    users.deleteUser.mockResolvedValue({ status: 500, error: 'boom' });
    await expect(accountRegistry.removeAccount(PERSON)).rejects.toThrow('remove account fay-fitter: boom');
  });

  it('releases an account from a role', async () => {
    users.removeUserRole.mockResolvedValue({ status: 200 });
    await accountRegistry.leaveRole(PERSON, 'fitter');
    expect(users.removeUserRole).toHaveBeenCalledWith({ id: 'u1', role: 'fitter' });
  });

  it('throws when an account cannot leave a role', async () => {
    users.removeUserRole.mockResolvedValue({ status: 500, error: 'boom' });
    await expect(accountRegistry.leaveRole(PERSON, 'fitter')).rejects.toThrow('release fay-fitter from fitter: boom');
  });
});
