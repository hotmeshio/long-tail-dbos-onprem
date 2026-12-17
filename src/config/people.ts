import { api } from '@hotmeshio/long-tail';

import { ROLE, ROLE_SCOPE, ROLE_TYPE } from '../modules/constants';

export interface Person { externalId: string; displayName: string; roles: string[] }

/** Every queue a machine works. The reviewer holds each one, to step in on any order or printer. */
const MACHINE_QUEUES = [ROLE.PRIORITIZING, ROLE.PRINTING, ROLE.PLATING, ROLE.HARVESTING, ROLE.MOUNTING, ROLE.EDGING, ROLE.INSPECTING];
/** The manual line's harvest and stations. The reviewer watches them too, to step in on any set. */
const MANUAL_QUEUES = [ROLE.BATCH_HARVESTING, ROLE.PRINT_HARVESTING, ROLE.GLUING, ROLE.TRIMMING, ROLE.QUALITY_INSPECTING];
/** Both lines' reviewing queues: one reviewer decides for units on the automated line and sets on the manual line. */
const REVIEWING = [ROLE.AUTOMATED_REVIEWING, ROLE.MANUAL_REVIEWING];

/** A member for every queue a person works, so each queue has someone to sign in as. */
export const people: Person[] = [
  { externalId: 'uma-unload', displayName: 'Uma (plates)', roles: [ROLE.HARVESTING, ROLE.PLATING] },
  { externalId: 'sam-servicing', displayName: 'Sam (servicing)', roles: [ROLE.PRINT_SERVICING, ROLE.GANTRY_SERVICING, ROLE.STATION_SERVICING] },
  { externalId: 'olive-operator', displayName: 'Olive (reviewer)', roles: [...REVIEWING, ...MACHINE_QUEUES, ...MANUAL_QUEUES] },
  { externalId: 'pat-packer', displayName: 'Pat (packer)', roles: [ROLE.PACKAGING, ROLE.COLLATING] },
  { externalId: 'lee-shift-lead', displayName: 'Lee (shift lead)', roles: [ROLE.SHIFT_LEAD, ...REVIEWING, ROLE.TRIALS] },
  { externalId: 'hana-harvester', displayName: 'Hana (manual harvesting)', roles: [ROLE.BATCH_HARVESTING, ROLE.PRINT_HARVESTING, ROLE.PRINT_SERVICING] },
  { externalId: 'gus-gluer', displayName: 'Gus (gluer)', roles: [ROLE.GLUING] },
  { externalId: 'tia-trimmer', displayName: 'Tia (trimmer)', roles: [ROLE.TRIMMING] },
  { externalId: 'quinn-inspector', displayName: 'Quinn (quality inspector)', roles: [ROLE.QUALITY_INSPECTING] },
];

const CONFLICT = 409;

interface Seat { role: string; type: string }

interface Held { id: string; displayName?: string; seats: Array<{ role: string; write_scope?: string }> }

const seatsOf = (person: Person): Seat[] => person.roles.map((role) => ({ role, type: ROLE_TYPE.MEMBER }));

async function findPerson(externalId: string): Promise<Held | null> {
  const listed = await api.users.listUsers({ search: externalId, limit: 50 });
  if (listed.status >= 400) throw new Error(`list users: ${listed.error ?? listed.status}`);
  type Row = { id: string; external_id?: string; display_name?: string; roles?: Held['seats'] };
  const users = (listed.data as { users?: Row[] } | undefined)?.users ?? [];
  const found = users.find((user) => user.external_id === externalId);
  return found ? { id: found.id, displayName: found.display_name, seats: found.roles ?? [] } : null;
}

const works = (held: Held, role: string): boolean =>
  held.seats.some((seat) => seat.role === role && seat.write_scope !== ROLE_SCOPE.NONE);

/** Seat the person on each of their queues they have yet to work. True when a seat was added. */
async function seatPerson(person: Person, held: Held): Promise<boolean> {
  const missing = seatsOf(person).filter((seat) => !works(held, seat.role));
  for (const seat of missing) {
    const result = await api.users.addUserRole({ id: held.id, ...seat });
    if (result.status === CONFLICT) continue;
    if (result.status >= 400) throw new Error(`seat ${person.externalId} on ${seat.role}: ${result.error ?? result.status}`);
  }
  return missing.length > 0;
}

/** Give the person the name they are declared with. */
async function namePerson(person: Person, held: Held): Promise<void> {
  if (held.displayName === undefined || held.displayName === person.displayName) return;
  const result = await api.users.updateUser({ id: held.id, display_name: person.displayName });
  if (result.status >= 400) throw new Error(`name ${person.externalId}: ${result.error ?? result.status}`);
}

export interface SeededPeople {
  created: string[];
  /** People already on the site who joined a queue they are now declared on. */
  seated: string[];
}

/**
 * Create the people who are missing, and give the others their declared name
 * and a working seat on every queue they are declared on. A person signs in with `password`; with none set the
 * account exists as a member of its queue.
 */
export async function seedPeople(password?: string): Promise<SeededPeople> {
  const seeded: SeededPeople = { created: [], seated: [] };
  for (const person of people) {
    const held = await findPerson(person.externalId);
    if (held) {
      await namePerson(person, held);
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
