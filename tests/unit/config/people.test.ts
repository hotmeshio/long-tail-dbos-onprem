import { beforeEach, describe, expect, it, vi } from 'vitest';

const users = vi.hoisted(() => ({ listUsers: vi.fn(), createUser: vi.fn(), addUserRole: vi.fn() }));
vi.mock('@hotmeshio/long-tail', () => ({ api: { users } }));

import { people, seedPeople } from '../../../src/config/people';
import { ROLE, ROLE_SCOPE, ROLE_TYPE } from '../../../src/modules/constants';

const PASSWORD = 'pw-for-test';

describe('seedPeople', () => {
  beforeEach(() => {
    users.listUsers.mockReset();
    users.createUser.mockReset();
    users.addUserRole.mockReset();
    users.addUserRole.mockResolvedValue({ status: 201, data: {} });
    users.listUsers.mockResolvedValue({ status: 200, data: { users: [] } });
    users.createUser.mockResolvedValue({ status: 201, data: {} });
  });

  it('names a person for every queue a person works', () => {
    const roles = people.flatMap((person) => person.roles);
    expect(roles).toEqual([
      ROLE.HARVESTING, ROLE.PLATING, ROLE.PRINT_SERVICING, ROLE.GANTRY_SERVICING, ROLE.REVIEWING,
      ROLE.PACKAGE, ROLE.BIN, ROLE.SHIFT_LEAD, ROLE.REVIEWING,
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
      roles: [{ role: ROLE.PACKAGE, type: ROLE_TYPE.MEMBER }, { role: ROLE.BIN, type: ROLE_TYPE.MEMBER }],
    });
  });

  it('gives the operator a read-only seat on each order queue', async () => {
    await seedPeople(PASSWORD);
    const olive = users.createUser.mock.calls.map(([input]) => input).find((input) => input.external_id === 'olive-operator');
    const watch = (role: string) => ({ role, type: ROLE_TYPE.MEMBER, read_scope: ROLE_SCOPE.ALL, write_scope: ROLE_SCOPE.NONE });
    expect(olive.roles).toEqual([
      { role: ROLE.REVIEWING, type: ROLE_TYPE.MEMBER },
      watch(ROLE.PRINTING), watch(ROLE.EDGING), watch(ROLE.MOUNTING), watch(ROLE.INSPECTING),
    ]);
  });

  it('creates people without a password when none is set', async () => {
    await seedPeople();
    for (const [input] of users.createUser.mock.calls) expect(input).not.toHaveProperty('password');
  });

  const existing = (externalId: string, roles: string[]) => {
    users.listUsers.mockImplementation(async ({ search }: { search: string }) => ({
      status: 200,
      data: { users: search === externalId ? [{ id: 'held-id', external_id: externalId, roles: roles.map((role) => ({ role })) }] : [] },
    }));
  };

  it('leaves a person who already holds their queues', async () => {
    existing('pat-packer', [ROLE.PACKAGE, ROLE.BIN]);
    const { created, seated } = await seedPeople(PASSWORD);
    expect(created).not.toContain('pat-packer');
    expect(created).toHaveLength(people.length - 1);
    expect(seated).toEqual([]);
    expect(users.addUserRole).not.toHaveBeenCalled();
  });

  it('seats a person already on the site on the queues they have yet to join', async () => {
    existing('olive-operator', ['line-operator', ROLE.PRINTING]);
    const { created, seated } = await seedPeople(PASSWORD);
    expect(seated).toEqual(['olive-operator']);
    expect(created).not.toContain('olive-operator');
    expect(users.addUserRole.mock.calls.map(([input]) => input)).toEqual([
      { id: 'held-id', role: ROLE.REVIEWING, type: ROLE_TYPE.MEMBER },
      ...[ROLE.EDGING, ROLE.MOUNTING, ROLE.INSPECTING].map((role) => ({
        id: 'held-id', role, type: ROLE_TYPE.MEMBER, read_scope: ROLE_SCOPE.ALL, write_scope: ROLE_SCOPE.NONE,
      })),
    ]);
  });

  it('throws when a person cannot join a queue', async () => {
    existing('pat-packer', [ROLE.PACKAGE]);
    users.addUserRole.mockResolvedValue({ status: 500, error: 'boom' });
    await expect(seedPeople(PASSWORD)).rejects.toThrow(`seat pat-packer on ${ROLE.BIN}: boom`);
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
