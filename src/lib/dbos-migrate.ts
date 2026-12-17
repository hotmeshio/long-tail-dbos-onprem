import { DBOS } from '@dbos-inc/dbos-sdk';
import { Client, type ClientConfig } from 'pg';

/** The advisory lock nodes take in turn to migrate the DBOS system tables. */
export const DBOS_MIGRATE_LOCK = 'lt-onprem:dbos-migrate';

const LOCK_RETRY_MS = 250;

/**
 * Migrates the DBOS system tables with one node at a time. DBOS's migration
 * is not safe to run from several processes at once, and the nodes of a site
 * start together. The lock is held on the site's own database, which exists
 * before the DBOS system database does. A node asks for the lock and waits
 * between asks: a statement left waiting on the lock would hold up the
 * migration's concurrent index builds.
 */
export async function migrateDbos(systemDatabaseUrl: string, lockDatabase: ClientConfig): Promise<void> {
  const client = new Client(lockDatabase);
  await client.connect();
  try {
    while (!await tryLock(client)) await new Promise((r) => setTimeout(r, LOCK_RETRY_MS));
    await DBOS.migrate(systemDatabaseUrl);
  } finally {
    // Ending the session releases the lock
    await client.end();
  }
}

async function tryLock(client: Client): Promise<boolean> {
  const { rows } = await client.query('SELECT pg_try_advisory_lock(hashtext($1)) AS locked', [DBOS_MIGRATE_LOCK]);
  return rows[0]?.locked === true;
}
