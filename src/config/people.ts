import { api } from '@hotmeshio/long-tail';

import { ROLE, ROLE_SCOPE, ROLE_TYPE } from '../modules/constants';

export interface Person { externalId: string; displayName: string; roles: string[]; watches?: string[] }

const ORDER_STEPS = [ROLE.PRINTING, ROLE.EDGING, ROLE.MOUNTING, ROLE.INSPECTING];

/**
 * A member for every queue a person works, so each queue has someone to sign in as.
 * `watches` are queues the person reads and leaves to others to work.
 */
export const people: Person[] = [
  { externalId: 'uma-unload', displayName: 'Uma (plates)', roles: [ROLE.HARVESTING, ROLE.PLATING] },
  { externalId: 'sam-servicing', displayName: 'Sam (servicing)', roles: [ROLE.PRINT_SERVICING, ROLE.GANTRY_SERVICING] },
  { externalId: 'olive-operator', displayName: 'Olive (operator)', roles: [ROLE.REVIEWING], watches: ORDER_STEPS },
  { externalId: 'pat-packer', displayName: 'Pat (packer)', roles: [ROLE.PACKAGE, ROLE.BIN] },
  { externalId: 'lee-shift-lead', displayName: 'Lee (shift lead)', roles: [ROLE.SHIFT_LEAD, ROLE.REVIEWING] },
];

const CONFLICT = 409;

interface Seat { role: string; type: string; read_scope?: string; write_scope?: string }

interface Held { id: string; roles: string[] }

const seatsOf = (person: Person): Seat[] => [
  ...person.roles.map((role) => ({ role, type: ROLE_TYPE.MEMBER })),
  ...(person.watches ?? []).map((role) => ({
    role,
    type: ROLE_TYPE.MEMBER,
    read_scope: ROLE_SCOPE.ALL,
    write_scope: ROLE_SCOPE.NONE,
  })),
];

async function findPerson(externalId: string): Promise<Held | null> {
  const listed = await api.users.listUsers({ search: externalId, limit: 50 });
  if (listed.status >= 400) throw new Error(`list users: ${listed.error ?? listed.status}`);
  type Row = { id: string; external_id?: string; roles?: Array<{ role: string }> };
  const users = (listed.data as { users?: Row[] } | undefined)?.users ?? [];
  const found = users.find((user) => user.external_id === externalId);
  return found ? { id: found.id, roles: (found.roles ?? []).map((entry) => entry.role) } : null;
}

/** Seat the person on each of their queues they have yet to join. True when a seat was added. */
async function seatPerson(person: Person, held: Held): Promise<boolean> {
  const missing = seatsOf(person).filter((seat) => !held.roles.includes(seat.role));
  for (const seat of missing) {
    const result = await api.users.addUserRole({ id: held.id, ...seat });
    if (result.status === CONFLICT) continue;
    if (result.status >= 400) throw new Error(`seat ${person.externalId} on ${seat.role}: ${result.error ?? result.status}`);
  }
  return missing.length > 0;
}

export interface SeededPeople {
  created: string[];
  /** People already on the site who joined a queue they are now declared on. */
  seated: string[];
}

/**
 * Create the people who are missing, and seat the others on every queue they
 * are declared on. A person signs in with `password`; with none set the
 * account exists as a member of its queue.
 */
export async function seedPeople(password?: string): Promise<SeededPeople> {
  const seeded: SeededPeople = { created: [], seated: [] };
  for (const person of people) {
    const held = await findPerson(person.externalId);
    if (held) {
      if (await seatPerson(person, held)) seeded.seated.push(person.externalId);
      continue;
    }
    const result = await api.users.createUser({
      external_id: person.externalId,
      display_name: person.displayName,
      ...(password ? { password } : {}),
      roles: seatsOf(person),
    });
    if (result.status === CONFLICT) continue;
    if (result.status >= 400) throw new Error(`create user ${person.externalId}: ${result.error ?? result.status}`);
    seeded.created.push(person.externalId);
  }
  return seeded;
}
