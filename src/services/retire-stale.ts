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

/** An account as the site holds it: a machine's bot, a line controller, or a person. */
export interface ListedAccount {
  id: string;
  externalId: string;
  bot: boolean;
  roles: string[];
}

/** The accounts a site holds, and the ways to retire one. */
export interface AccountRegistry {
  listAccounts(): Promise<ListedAccount[]>;
  removeAccount(account: ListedAccount): Promise<void>;
  leaveRole(account: ListedAccount, role: string): Promise<void>;
}

/** What the site declares: its fleets, its roles, and its people. */
export interface DeclaredFloor {
  siteId: string;
  fleets: readonly string[];
  roles: readonly string[];
  people: readonly string[];
}

export interface RetiredAccounts {
  removed: string[];
  released: string[];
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

/** True for the bot of a machine or line controller whose fleet the site no longer declares. */
export function isStaleBot(externalId: string, floor: DeclaredFloor): boolean {
  const controller = `line-controller-${floor.siteId}-`;
  if (externalId.startsWith(controller)) return !floor.fleets.includes(externalId.slice(controller.length));
  const machine = `machine-${floor.siteId}-`;
  if (!externalId.startsWith(machine)) return false;
  const address = externalId.slice(machine.length);
  return !floor.fleets.some((fleetId) => address.startsWith(`${fleetId}-`));
}

/**
 * Retire the accounts of an earlier floor. The bot of a retired fleet is
 * removed. A person leaves each role the site no longer declares, and a person
 * the site no longer declares is removed once every role they held is gone.
 */
export async function retireStaleAccounts(floor: DeclaredFloor, registry: AccountRegistry): Promise<RetiredAccounts> {
  const roles = new Set(floor.roles);
  const people = new Set(floor.people);
  const retired: RetiredAccounts = { removed: [], released: [] };
  for (const account of await registry.listAccounts()) {
    if (account.bot) {
      if (!isStaleBot(account.externalId, floor)) continue;
      await registry.removeAccount(account);
      retired.removed.push(account.externalId);
      continue;
    }
    const stale = account.roles.filter((role) => !roles.has(role));
    if (stale.length === 0) continue;
    if (stale.length === account.roles.length && !people.has(account.externalId)) {
      await registry.removeAccount(account);
      retired.removed.push(account.externalId);
      continue;
    }
    for (const role of stale) await registry.leaveRole(account, role);
    retired.released.push(account.externalId);
  }
  return retired;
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
