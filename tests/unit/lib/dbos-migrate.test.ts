import { DBOS } from '@dbos-inc/dbos-sdk';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DBOS_MIGRATE_LOCK, migrateDbos } from '../../../src/lib/dbos-migrate';

const calls: string[] = [];
const client = {
  connect: vi.fn(async () => { calls.push('connect'); }),
  query: vi.fn(async () => { calls.push('lock'); return { rows: [{ locked: true }] }; }),
  end: vi.fn(async () => { calls.push('end'); }),
};
vi.mock('pg', () => ({ Client: vi.fn(function () { return client; }) }));
vi.mock('@dbos-inc/dbos-sdk', () => ({ DBOS: { migrate: vi.fn(async () => { calls.push('migrate'); }) } }));

const URL = 'postgresql://u:p@db:5432/longtail';
const SITE_DB = { host: 'db', port: 5432, user: 'u', password: 'p', database: 'longtail' };

beforeEach(() => {
  calls.length = 0;
  vi.clearAllMocks();
});

describe('migrateDbos', () => {
  it('migrates under the lock, then ends the session that holds it', async () => {
    await migrateDbos(URL, SITE_DB);
    expect(calls).toEqual(['connect', 'lock', 'migrate', 'end']);
    expect(client.query).toHaveBeenCalledWith(expect.stringContaining('pg_try_advisory_lock'), [DBOS_MIGRATE_LOCK]);
    expect(DBOS.migrate).toHaveBeenCalledWith(URL);
  });

  it('asks again while another node holds the lock, and migrates once it is free', async () => {
    client.query.mockResolvedValueOnce({ rows: [{ locked: false }] });
    await migrateDbos(URL, SITE_DB);
    expect(client.query).toHaveBeenCalledTimes(2);
    expect(DBOS.migrate).toHaveBeenCalledTimes(1);
  });

  it('a failed migration still ends the session, and the error reaches the caller', async () => {
    vi.mocked(DBOS.migrate).mockRejectedValueOnce(new Error('migration failed'));
    await expect(migrateDbos(URL, SITE_DB)).rejects.toThrow('migration failed');
    expect(client.end).toHaveBeenCalledTimes(1);
  });

  it('a lock that cannot be taken stops the start before any migration', async () => {
    client.query.mockRejectedValueOnce(new Error('connection lost'));
    await expect(migrateDbos(URL, SITE_DB)).rejects.toThrow('connection lost');
    expect(DBOS.migrate).not.toHaveBeenCalled();
    expect(client.end).toHaveBeenCalledTimes(1);
  });
});
