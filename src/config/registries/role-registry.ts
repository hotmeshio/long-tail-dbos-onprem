import { api } from '@hotmeshio/long-tail';

import type { ListedRole, RoleRegistry } from '../../services/retire-stale';

const OK = 200;
const IN_USE = 409;

/** The site's roles as Long Tail holds them. */
export const roleRegistry: RoleRegistry = {
  listRoles: async () => {
    const listed = await api.roles.listRolesWithDetails();
    if (listed.status !== OK) throw new Error(`list roles: ${listed.error ?? listed.status}`);
    return (listed.data as { roles: ListedRole[] }).roles;
  },
  removeRole: async (role) => {
    const removed = await api.roles.deleteRole({ role });
    if (removed.status === OK) return true;
    if (removed.status === IN_USE) return false;
    throw new Error(`remove role ${role}: ${removed.error ?? removed.status}`);
  },
  hideRole: async (role) => {
    const hidden = await api.roles.updateRole({ role, ops_visible: false, parent_role: null });
    if (hidden.status !== OK) throw new Error(`hide role ${role}: ${hidden.error ?? hidden.status}`);
  },
};
