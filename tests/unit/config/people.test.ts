import { beforeEach, describe, expect, it, vi } from 'vitest';

const users = vi.hoisted(() => ({ listUsers: vi.fn(), createUser: vi.fn(), addUserRole: vi.fn(), updateUser: vi.fn() }));
vi.mock('@hotmeshio/long-tail', () => ({ api: { users } }));

import { people, seedPeople } from '../../../src/config/people';
import { ROLE, ROLE_SCOPE, ROLE_TYPE } from '../../../src/modules/constants';

const PASSWORD = 'pw-for-test';
const REVIEWER_QUEUES = [
  ROLE.REVIEWER, ROLE.PRIORITIZING, ROLE.PRINTING, ROLE.PLATING, ROLE.HARVESTING, ROLE.EDGING, ROLE.MOUNTING, ROLE.INSPECTING,
];

describe('seedPeople', () => {
  beforeEach(() => {
    users.listUsers.mockReset();
    users.createUser.mockReset();
    users.addUserRole.mockReset();
    users.addUserRole.mockResolvedValue({ status: 201, data: {} });
    users.updateUser.mockReset();
    users.updateUser.mockResolvedValue({ status: 200, data: {} });
    users.listUsers.mockResolvedValue({ status: 200, data: { users: [] } });
    users.createUser.mockResolvedValue({ status: 201, data: {} });
  });

  it('names a person for every queue a person works', () => {
    const roles = people.flatMap((person) => person.roles);
    expect(roles).toEqual([
      ROLE.HARVESTING, ROLE.PLATING, ROLE.PRINT_SERVICING, ROLE.GANTRY_SERVICING, ROLE.STATION_SERVICING, ...REVIEWER_QUEUES,
      ROLE.PACKAGING, ROLE.COLLATING, ROLE.SHIFT_LEAD, ROLE.REVIEWER, ROLE.TRIALS,
    ]);
    expect(new Set(people.map((person) => person.externalId)).size).toBe(people.length);
  });

  it('creates each missing person as a member of their queues', async () => {
    const { created } = await seedPeople(PASSWORD);
    expect(created).toEqual(people.map((person) => person.externalId));
    expect(users.createUser).toHaveBeenCalledWith({
      external_id: 'pat-packer',
      display_name: 'Pat (packer)',
      password: PASSWORD,
      roles: [{ role: ROLE.PACKAGING, type: ROLE_TYPE.MEMBER }, { role: ROLE.COLLATING, type: ROLE_TYPE.MEMBER }],
    });
  });

  it('seats the reviewer on the reviewer queue and on every queue a machine works', async () => {
    await seedPeople(PASSWORD);
    const olive = users.createUser.mock.calls.map(([input]) => input).find((input) => input.external_id === 'olive-operator');
    expect(olive.display_name).toBe('Olive (reviewer)');
    expect(olive.roles).toEqual(REVIEWER_QUEUES.map((role) => ({ role, type: ROLE_TYPE.MEMBER })));
  });

  it('creates people without a password when none is set', async () => {
    await seedPeople();
    for (const [input] of users.createUser.mock.calls) expect(input).not.toHaveProperty('password');
  });

  type HeldSeat = string | { role: string; write_scope: string };
  const existing = (externalId: string, seats: HeldSeat[], displayName?: string) => {
    const roles = seats.map((seat) => (typeof seat === 'string' ? { role: seat } : seat));
    const user = { id: 'held-id', external_id: externalId, ...(displayName ? { display_name: displayName } : {}), roles };
    users.listUsers.mockImplementation(async ({ search }: { search: string }) => ({
      status: 200,
      data: { users: search === externalId ? [user] : [] },
    }));
  };

  it('leaves a person who already holds their queues', async () => {
    existing('pat-packer', [ROLE.PACKAGING, ROLE.COLLATING], 'Pat (packer)');
    const { created, seated } = await seedPeople(PASSWORD);
    expect(created).not.toContain('pat-packer');
    expect(created).toHaveLength(people.length - 1);
    expect(seated).toEqual([]);
    expect(users.addUserRole).not.toHaveBeenCalled();
    expect(users.updateUser).not.toHaveBeenCalled();
  });

  it('seats a person already on the site on the queues they have yet to work', async () => {
    const readOnly = { role: ROLE.EDGING, write_scope: ROLE_SCOPE.NONE };
    existing('olive-operator', ['line-operator', ROLE.REVIEWER, { role: ROLE.PRINTING, write_scope: ROLE_SCOPE.ALL }, readOnly]);
    const { created, seated } = await seedPeople(PASSWORD);
    expect(seated).toEqual(['olive-operator']);
    expect(created).not.toContain('olive-operator');
    expect(users.addUserRole.mock.calls.map(([input]) => input)).toEqual(
      [ROLE.PRIORITIZING, ROLE.PLATING, ROLE.HARVESTING, ROLE.EDGING, ROLE.MOUNTING, ROLE.INSPECTING].map((role) => ({ id: 'held-id', role, type: ROLE_TYPE.MEMBER })),
    );
  });

  it('gives a person already on the site the name they are declared with', async () => {
    existing('olive-operator', REVIEWER_QUEUES, 'Olive (operator)');
    const { seated } = await seedPeople(PASSWORD);
    expect(seated).toEqual([]);
    expect(users.updateUser).toHaveBeenCalledWith({ id: 'held-id', display_name: 'Olive (reviewer)' });
  });

  it('throws when a person cannot be named', async () => {
    existing('olive-operator', REVIEWER_QUEUES, 'Olive (operator)');
    users.updateUser.mockResolvedValue({ status: 500, error: 'boom' });
    await expect(seedPeople(PASSWORD)).rejects.toThrow('name olive-operator: boom');
  });

  it('throws when a person cannot join a queue', async () => {
    existing('pat-packer', [ROLE.PACKAGING]);
    users.addUserRole.mockResolvedValue({ status: 500, error: 'boom' });
    await expect(seedPeople(PASSWORD)).rejects.toThrow(`seat pat-packer on ${ROLE.COLLATING}: boom`);
  });

  it('matches the whole id, not a search hit that contains it', async () => {
    users.listUsers.mockResolvedValue({ status: 200, data: { users: [{ external_id: 'pat-packer-2' }] } });
    expect((await seedPeople(PASSWORD)).created).toHaveLength(people.length);
  });

  it('skips a person another start created first', async () => {
    users.createUser.mockResolvedValueOnce({ status: 409, error: 'exists' });
    const { created } = await seedPeople(PASSWORD);
    expect(created).toEqual(people.slice(1).map((person) => person.externalId));
  });

  it('throws when a person cannot be created', async () => {
    users.createUser.mockResolvedValue({ status: 500, error: 'boom' });
    await expect(seedPeople(PASSWORD)).rejects.toThrow('create user uma-unload: boom');
  });

  it('throws when people cannot be listed', async () => {
    users.listUsers.mockResolvedValue({ status: 500, error: 'down' });
    await expect(seedPeople(PASSWORD)).rejects.toThrow('list users: down');
  });
});
