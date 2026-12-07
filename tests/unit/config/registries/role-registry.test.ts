import { beforeEach, describe, expect, it, vi } from 'vitest';

const roles = vi.hoisted(() => ({ listRolesWithDetails: vi.fn(), deleteRole: vi.fn(), updateRole: vi.fn() }));
vi.mock('@hotmeshio/long-tail', () => ({ api: { roles } }));

import { roleRegistry } from '../../../../src/config/registries/role-registry';

describe('roleRegistry', () => {
  beforeEach(() => {
    for (const call of Object.values(roles)) call.mockReset();
  });

  it('lists the roles Long Tail holds', async () => {
    const listed = [{ role: 'printing', ops_visible: true, parent_role: null }];
    roles.listRolesWithDetails.mockResolvedValue({ status: 200, data: { roles: listed } });
    expect(await roleRegistry.listRoles()).toEqual(listed);
  });

  it('throws when the roles cannot be listed', async () => {
    roles.listRolesWithDetails.mockResolvedValue({ status: 500, error: 'pool closed' });
    await expect(roleRegistry.listRoles()).rejects.toThrow('list roles: pool closed');
  });

  it('removes a role, and says so', async () => {
    roles.deleteRole.mockResolvedValue({ status: 200, data: { deleted: true } });
    expect(await roleRegistry.removeRole('trimmer')).toBe(true);
    expect(roles.deleteRole).toHaveBeenCalledWith({ role: 'trimmer' });
  });

  it('keeps a role still in use', async () => {
    roles.deleteRole.mockResolvedValue({ status: 409, error: 'Role is assigned to 2 user(s).' });
    expect(await roleRegistry.removeRole('fitter')).toBe(false);
  });

  it('throws when a removal fails', async () => {
    roles.deleteRole.mockResolvedValue({ status: 500, error: 'pool closed' });
    await expect(roleRegistry.removeRole('fitter')).rejects.toThrow('remove role fitter: pool closed');
  });

  it('takes a role off the Pace Board and out of the sequence', async () => {
    roles.updateRole.mockResolvedValue({ status: 200, data: {} });
    await roleRegistry.hideRole('line-print');
    expect(roles.updateRole).toHaveBeenCalledWith({ role: 'line-print', ops_visible: false, parent_role: null });
  });

  it('throws when a role cannot be hidden', async () => {
    roles.updateRole.mockResolvedValue({ status: 404, error: 'Role not found' });
    await expect(roleRegistry.hideRole('line-print')).rejects.toThrow('hide role line-print: Role not found');
  });
});
