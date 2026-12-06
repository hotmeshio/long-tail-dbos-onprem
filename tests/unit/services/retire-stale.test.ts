import { describe, expect, it, vi } from 'vitest';

import { retireStaleFleets, retireStaleRoles, type ListedRole } from '../../../src/services/retire-stale';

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
