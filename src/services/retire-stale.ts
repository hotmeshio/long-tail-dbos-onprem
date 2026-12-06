/** The fleets a site has in its registry, and the way to retire one. */
export interface FleetRegistry {
  listFleetIds(): Promise<string[]>;
  retireFleet(fleetId: string): Promise<void>;
}

export interface ListedRole {
  role: string;
  ops_visible?: boolean;
  parent_role?: string | null;
}

/** The roles a site holds, and the ways to take one off the floor. */
export interface RoleRegistry {
  listRoles(): Promise<ListedRole[]>;
  /** True when the role was removed. A role still in use stays. */
  removeRole(role: string): Promise<boolean>;
  /** Take the role off the Pace Board. */
  hideRole(role: string): Promise<void>;
}

export interface RetiredRoles {
  removed: string[];
  hidden: string[];
}

/** Retire every fleet the site no longer declares, and name them. */
export async function retireStaleFleets(declared: readonly string[], registry: FleetRegistry): Promise<string[]> {
  const keep = new Set(declared);
  const stale = (await registry.listFleetIds()).filter((fleetId) => !keep.has(fleetId));
  for (const fleetId of stale) await registry.retireFleet(fleetId);
  return stale;
}

/** Remove every role the site no longer declares. A role still in use leaves the Pace Board and stays. */
export async function retireStaleRoles(declared: readonly string[], registry: RoleRegistry): Promise<RetiredRoles> {
  const keep = new Set(declared);
  const retired: RetiredRoles = { removed: [], hidden: [] };
  for (const entry of await registry.listRoles()) {
    if (keep.has(entry.role)) continue;
    if (await registry.removeRole(entry.role)) {
      retired.removed.push(entry.role);
    } else if (entry.ops_visible || entry.parent_role) {
      await registry.hideRole(entry.role);
      retired.hidden.push(entry.role);
    }
  }
  return retired;
}
