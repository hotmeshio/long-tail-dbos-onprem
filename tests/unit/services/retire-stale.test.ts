import { describe, expect, it, vi } from 'vitest';

import {
  isStaleBot, retireStaleAccounts, retireStaleFleets, retireStaleRoles, type ListedAccount, type ListedRole,
} from '../../../src/services/retire-stale';

const fleets = (ids: string[]) => ({
  listFleetIds: vi.fn(async () => ids),
  retireFleet: vi.fn(async (_fleetId: string) => undefined),
});

const roleBook = (listed: ListedRole[], inUse: string[] = []) => ({
  listRoles: vi.fn(async () => listed),
  removeRole: vi.fn(async (role: string) => !inUse.includes(role)),
  hideRole: vi.fn(async (_role: string) => undefined),
});

describe('retireStaleFleets', () => {
  it('retires each fleet the site no longer declares', async () => {
    const registry = fleets(['printers', 'line-1', 'gantry', 'cell-1']);
    expect(await retireStaleFleets(['printers', 'gantry', 'stations'], registry)).toEqual(['line-1', 'cell-1']);
    expect(registry.retireFleet.mock.calls.map(([fleetId]) => fleetId)).toEqual(['line-1', 'cell-1']);
  });

  it('retires nothing when every fleet is declared', async () => {
    const registry = fleets(['printers']);
    expect(await retireStaleFleets(['printers', 'gantry'], registry)).toEqual([]);
    expect(registry.retireFleet).not.toHaveBeenCalled();
  });

  it('throws when the registry cannot be read', async () => {
    const registry = { ...fleets([]), listFleetIds: vi.fn(async () => { throw new Error('registry down'); }) };
    await expect(retireStaleFleets([], registry)).rejects.toThrow('registry down');
  });
});

describe('retireStaleRoles', () => {
  it('removes each role the site no longer declares', async () => {
    const registry = roleBook([{ role: 'printing' }, { role: 'trimmer' }, { role: 'gluer' }]);
    expect(await retireStaleRoles(['printing'], registry)).toEqual({ removed: ['trimmer', 'gluer'], hidden: [] });
    expect(registry.removeRole).not.toHaveBeenCalledWith('printing');
  });

  it('takes a role still in use off the Pace Board', async () => {
    const registry = roleBook([{ role: 'line-print', ops_visible: true }, { role: 'fitter', parent_role: 'line-print' }], ['line-print', 'fitter']);
    expect(await retireStaleRoles([], registry)).toEqual({ removed: [], hidden: ['line-print', 'fitter'] });
    expect(registry.hideRole.mock.calls.map(([role]) => role)).toEqual(['line-print', 'fitter']);
  });

  it('leaves a role in use that the Pace Board already omits', async () => {
    const registry = roleBook([{ role: 'floor-lead', ops_visible: false, parent_role: null }], ['floor-lead']);
    expect(await retireStaleRoles([], registry)).toEqual({ removed: [], hidden: [] });
    expect(registry.hideRole).not.toHaveBeenCalled();
  });
});

const FLOOR = { siteId: 'site-1', fleets: ['printers', 'gantry', 'stations'], roles: ['harvesting', 'reviewing', 'admin'], people: ['uma-unload'] };

const bot = (externalId: string, roles: string[] = []): ListedAccount => ({ id: `id-${externalId}`, externalId, bot: true, roles });
const person = (externalId: string, roles: string[]): ListedAccount => ({ id: `id-${externalId}`, externalId, bot: false, roles });

const accountBook = (listed: ListedAccount[]) => ({
  listAccounts: vi.fn(async () => listed),
  removeAccount: vi.fn(async (_account: ListedAccount) => undefined),
  leaveRole: vi.fn(async (_account: ListedAccount, _role: string) => undefined),
});

describe('isStaleBot', () => {
  it('keeps the bots of a declared fleet', () => {
    expect(isStaleBot('machine-site-1-printers-PRN-003', FLOOR)).toBe(false);
    expect(isStaleBot('line-controller-site-1-stations', FLOOR)).toBe(false);
  });

  it('names the bots of a fleet the site no longer declares', () => {
    expect(isStaleBot('machine-site-1-print-1-PRN-003', FLOOR)).toBe(true);
    expect(isStaleBot('machine-site-1-finish-1-trim-02', FLOOR)).toBe(true);
    expect(isStaleBot('line-controller-site-1-cell-1', FLOOR)).toBe(true);
  });

  it('keeps every other bot', () => {
    for (const externalId of ['dbos-workflows', 'lt-system', 'mcp-service', 'broker-gantry', 'machine-site-2-print-1-PRN-001']) {
      expect(isStaleBot(externalId, FLOOR)).toBe(false);
    }
  });
});

describe('retireStaleAccounts', () => {
  it('removes the bots of retired fleets and keeps the rest', async () => {
    const registry = accountBook([
      bot('machine-site-1-printers-PRN-001', ['printers']),
      bot('machine-site-1-print-1-PRN-001', ['printer-fleet']),
      bot('line-controller-site-1-line-1', ['mount-cell']),
      bot('broker-printing', ['printer-fleet']),
    ]);
    expect(await retireStaleAccounts(FLOOR, registry)).toEqual({
      removed: ['machine-site-1-print-1-PRN-001', 'line-controller-site-1-line-1'],
      released: [],
    });
    expect(registry.removeAccount).toHaveBeenCalledTimes(2);
    expect(registry.leaveRole).not.toHaveBeenCalled();
  });

  it('removes a person whose every role is retired', async () => {
    const registry = accountBook([person('fay-fitter', ['fitter', 'gluer'])]);
    expect(await retireStaleAccounts(FLOOR, registry)).toEqual({ removed: ['fay-fitter'], released: [] });
    expect(registry.removeAccount).toHaveBeenCalledWith(person('fay-fitter', ['fitter', 'gluer']));
  });

  it('releases a declared person from retired roles and keeps the account', async () => {
    const uma = person('uma-unload', ['print-unload']);
    const registry = accountBook([uma]);
    expect(await retireStaleAccounts(FLOOR, registry)).toEqual({ removed: [], released: ['uma-unload'] });
    expect(registry.leaveRole).toHaveBeenCalledWith(uma, 'print-unload');
    expect(registry.removeAccount).not.toHaveBeenCalled();
  });

  it('releases a person who also holds a declared role', async () => {
    const lead = person('ida-lead', ['admin', 'trimmer', 'gluer']);
    const registry = accountBook([lead]);
    expect(await retireStaleAccounts(FLOOR, registry)).toEqual({ removed: [], released: ['ida-lead'] });
    expect(registry.leaveRole.mock.calls.map(([, role]) => role)).toEqual(['trimmer', 'gluer']);
  });

  it('leaves people whose roles are all declared, and people with no role', async () => {
    const registry = accountBook([person('superadmin', ['admin']), person('uma-unload', ['harvesting']), person('guest', [])]);
    expect(await retireStaleAccounts(FLOOR, registry)).toEqual({ removed: [], released: [] });
    expect(registry.removeAccount).not.toHaveBeenCalled();
    expect(registry.leaveRole).not.toHaveBeenCalled();
  });

  it('throws when the accounts cannot be read', async () => {
    const registry = { ...accountBook([]), listAccounts: vi.fn(async () => { throw new Error('accounts down'); }) };
    await expect(retireStaleAccounts(FLOOR, registry)).rejects.toThrow('accounts down');
  });
});
