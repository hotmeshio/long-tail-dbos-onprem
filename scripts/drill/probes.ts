import { Pool } from 'pg';

/** The key each fleet's gateway (and its device connector) leads under. */
const leadershipKey = (siteId: string, fleetId: string) => `lt-machine-line:${siteId}/${fleetId}`;

export interface DuplicatePrint { unitId: string; attempt: number; jobs: number }
export interface TrialRow { workflowId: string; status: string; completed: boolean }

/**
 * What the drill reads from the site's database. Every read gives up after a
 * few seconds, so a paused or restarting Postgres reads as unknown, not as a hang.
 */
export class SiteDb {
  private readonly pool: Pool;

  constructor(url: string) {
    this.pool = new Pool({ connectionString: url, max: 4, connectionTimeoutMillis: 2_000, query_timeout: 4_000 });
    this.pool.on('error', () => undefined);
  }

  async rows<T>(sql: string, values: unknown[] = []): Promise<T[]> {
    return (await this.pool.query(sql, values)).rows as T[];
  }

  /** The database's clock, so every window is measured on one clock. */
  async now(): Promise<Date> {
    return (await this.rows<{ now: Date }>('SELECT now()'))[0].now;
  }

  async fleets(siteId: string): Promise<string[]> {
    return (await this.rows<{ line_id: string }>('SELECT line_id FROM lt_machine_lines WHERE site_id = $1 AND enabled ORDER BY 1', [siteId])).map((r) => r.line_id);
  }

  /** The address of the session holding each fleet's leadership lock; null while no one holds it. */
  async leaders(siteId: string, fleets: string[]): Promise<Map<string, string | null>> {
    const held = await this.rows<{ fleet: string; addr: string | null }>(
      `SELECT f.fleet, host(a.client_addr) AS addr
         FROM unnest($2::text[]) AS f(fleet)
         LEFT JOIN pg_locks l ON l.locktype = 'advisory' AND l.granted AND l.objsubid = 1
          AND l.objid::bigint = (hashtext($1 || f.fleet)::bigint & 4294967295)
          AND l.classid::bigint = ((hashtext($1 || f.fleet)::bigint >> 32) & 4294967295)
         LEFT JOIN pg_stat_activity a ON a.pid = l.pid`,
      [leadershipKey(siteId, ''), fleets],
    );
    return new Map(held.map((r) => [r.fleet, r.addr]));
  }

  /** The executor has beaten within `freshSeconds`. */
  async beating(executorId: string, freshSeconds: number): Promise<boolean> {
    const [row] = await this.rows<{ n: number }>('SELECT count(*)::int AS n FROM long_tail_dbos.executor_heartbeats WHERE executor_id = $1 AND beat_at > now() - make_interval(secs => $2)', [executorId, freshSeconds]);
    return row.n > 0;
  }

  async trialsRunning(): Promise<number> {
    const [row] = await this.rows<{ n: number }>("SELECT count(*)::int AS n FROM dbos.workflow_status WHERE name IN ('floorTrial', 'floorTrialSuite') AND status = 'PENDING'");
    return row.n;
  }

  /** Printers resting idle: each holds a pending idling state row. */
  async printersIdle(machineIds: string[]): Promise<number> {
    const [row] = await this.rows<{ n: number }>(
      "SELECT count(DISTINCT metadata->>'machineId')::int AS n FROM lt_escalations WHERE status = 'pending' AND role = 'printer' AND subtype = 'idling' AND metadata->>'machineId' = ANY($1)",
      [machineIds],
    );
    return row.n;
  }

  async pendingOf(executorId: string): Promise<number> {
    const [row] = await this.rows<{ n: number }>("SELECT count(*)::int AS n FROM dbos.workflow_status WHERE status = 'PENDING' AND executor_id = $1", [executorId]);
    return row.n;
  }

  /** Pending workflows whose executor has not beaten within `staleSeconds`: work no live node owns. */
  async orphaned(staleSeconds: number): Promise<{ executorId: string; workflows: number }[]> {
    return this.rows(
      `SELECT w.executor_id AS "executorId", count(*)::int AS workflows
         FROM dbos.workflow_status w
         LEFT JOIN long_tail_dbos.executor_heartbeats h ON h.executor_id = w.executor_id AND h.beat_at > now() - make_interval(secs => $1)
        WHERE w.status = 'PENDING' AND h.executor_id IS NULL
        GROUP BY 1`,
      [staleSeconds],
    );
  }

  /** A print job sent more than once for one unit's attempt: a printer asked to print the same thing twice. */
  async duplicatePrints(since: Date): Promise<DuplicatePrint[]> {
    return this.rows(
      `SELECT metadata->>'unitId' AS "unitId", (metadata->>'attempt')::int AS attempt, count(*)::int AS jobs
         FROM lt_escalations
        WHERE role = 'printer' AND type = 'handoff' AND created_at >= $1
        GROUP BY 1, 2 HAVING count(*) > 1`,
      [since],
    );
  }

  async printsInFlight(since: Date): Promise<number> {
    const [row] = await this.rows<{ n: number }>("SELECT count(*)::int AS n FROM lt_escalations WHERE role = 'printer' AND type = 'handoff' AND status = 'pending' AND created_at >= $1", [since]);
    return row.n;
  }

  /** The state a machine's twin holds now: its pending state row's subtype. */
  async stateOf(machineId: string): Promise<string | null> {
    const [row] = await this.rows<{ subtype: string }>("SELECT subtype FROM lt_escalations WHERE type = 'machine-watch' AND status = 'pending' AND metadata->>'machineId' = $1 ORDER BY created_at DESC LIMIT 1", [machineId]);
    return row?.subtype ?? null;
  }

  /** Machines a person was asked to see to because they stayed offline past the grace, since a moment. */
  async calledOffline(since: Date): Promise<string[]> {
    return (await this.rows<{ machine: string }>(
      "SELECT DISTINCT metadata->>'machineId' AS machine FROM lt_escalations WHERE type = 'machine-offline' AND created_at >= $1 ORDER BY 1",
      [since],
    )).map((r) => r.machine);
  }

  /**
   * Each time a machine's twin read offline since a moment, and for how long. A
   * node that dies mid-session leaves its last will, so a printer can read
   * offline for the moment until the next leader says it is up.
   */
  async offlineStates(since: Date): Promise<{ machine: string; ms: number }[]> {
    return this.rows(
      `SELECT metadata->>'machineId' AS machine, (extract(epoch FROM coalesce(resolved_at, now()) - created_at) * 1000)::int AS ms
         FROM lt_escalations WHERE type = 'machine-watch' AND subtype = 'offline' AND created_at >= $1 ORDER BY created_at`,
      [since],
    );
  }

  /** Each trial's row: resolved and complete once its bag closed. */
  async trials(workflowIds: string[]): Promise<TrialRow[]> {
    return this.rows(
      `SELECT workflow_id AS "workflowId", status, coalesce((resolver_payload->>'completed')::boolean, false) AS completed
         FROM lt_escalations WHERE role = 'trials' AND workflow_id = ANY($1)`,
      [workflowIds],
    );
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
