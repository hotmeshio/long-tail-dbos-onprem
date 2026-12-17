import { beforeEach, describe, expect, it, vi } from 'vitest';

const users = vi.hoisted(() => ({ listUsers: vi.fn(), createUser: vi.fn(), addUserRole: vi.fn(), updateUser: vi.fn() }));
vi.mock('@hotmeshio/long-tail', () => ({ api: { users } }));

import { people, seedPeople } from '../../../src/config/people';
import { ROLE, ROLE_SCOPE, ROLE_TYPE } from '../../../src/modules/constants';

const PASSWORD = 'pw-for-test';
const REVIEWING = [ROLE.AUTOMATED_REVIEWING, ROLE.MANUAL_REVIEWING];
const MANUAL_STATIONS = [ROLE.GLUING, ROLE.TRIMMING, ROLE.QUALITY_INSPECTING];
const MANUAL_HARVEST = [ROLE.BATCH_HARVESTING, ROLE.PRINT_HARVESTING];
const REVIEWER_QUEUES = [
  ...REVIEWING, ROLE.PRIORITIZING, ROLE.PRINTING, ROLE.PLATING, ROLE.HARVESTING, ROLE.MOUNTING, ROLE.EDGING, ROLE.INSPECTING, ...MANUAL_HARVEST, ...MANUAL_STATIONS,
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
      ROLE.PACKAGING, ROLE.COLLATING, ROLE.SHIFT_LEAD, ...REVIEWING, ROLE.TRIALS,
      ...MANUAL_HARVEST, ROLE.PRINT_SERVICING, ...MANUAL_STATIONS,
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

  it('seats the reviewer on both reviewing queues, every queue a machine works, the manual harvest and every manual station', async () => {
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
    existing('olive-operator', ['line-operator', ROLE.AUTOMATED_REVIEWING, { role: ROLE.PRINTING, write_scope: ROLE_SCOPE.ALL }, readOnly]);
    const { created, seated } = await seedPeople(PASSWORD);
    expect(seated).toEqual(['olive-operator']);
    expect(created).not.toContain('olive-operator');
    expect(users.addUserRole.mock.calls.map(([input]) => input)).toEqual(
      [ROLE.MANUAL_REVIEWING, ROLE.PRIORITIZING, ROLE.PLATING, ROLE.HARVESTING, ROLE.MOUNTING, ROLE.EDGING, ROLE.INSPECTING, ...MANUAL_HARVEST, ...MANUAL_STATIONS]
        .map((role) => ({ id: 'held-id', role, type: ROLE_TYPE.MEMBER })),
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

  it('seats a person on each manual station, and one harvester for the manual line', () => {
    const holders = (role: string) => people.filter((person) => person.roles.includes(role)).map((person) => person.externalId);
    expect(holders(ROLE.GLUING)).toEqual(['olive-operator', 'gus-gluer']);
    expect(holders(ROLE.TRIMMING)).toEqual(['olive-operator', 'tia-trimmer']);
    expect(holders(ROLE.QUALITY_INSPECTING)).toEqual(['olive-operator', 'quinn-inspector']);
    expect(holders(ROLE.MANUAL_REVIEWING)).toEqual(['olive-operator', 'lee-shift-lead']);
    for (const role of MANUAL_HARVEST) expect(holders(role)).toEqual(['olive-operator', 'hana-harvester']);
    expect(holders(ROLE.HARVESTING)).not.toContain('hana-harvester');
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
