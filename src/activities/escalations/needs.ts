import { api, createClient, type LTClient } from '@hotmeshio/long-tail';

import { workflowBotId } from '../../config/workflow-bot';
import { ESCALATION_STATUS, OUTCOME } from '../../modules/constants';

interface Bot { id: string; external_id: string }
interface Row { id: string; metadata?: Record<string, unknown> | null }
type Result = { status: number; data?: unknown; error?: string };

const PAGE = 50;
const clients = new Map<string, LTClient>();

function ok<T>(what: string, result: Result): T {
  if (result.status >= 400) throw new Error(`${what}: ${result.error ?? result.status}`);
  return result.data as T;
}

function rowsOf(data: unknown): Row[] {
  if (Array.isArray(data)) return data as Row[];
  return (data as { escalations?: Row[] } | undefined)?.escalations ?? [];
}

function clientFor(userId: string): LTClient {
  let client = clients.get(userId);
  if (!client) clients.set(userId, client = createClient({ auth: { userId } }));
  return client;
}

/** Fleet accounts already found, by external id. An account not found yet is looked up again. */
const fleetBots = new Map<string, string>();

/** The client that acts as a fleet: its account when it has one, else the workflow bot. */
async function fleetClient(fleetAccount: string): Promise<LTClient> {
  const known = fleetBots.get(fleetAccount);
  if (known) return clientFor(known);
  const listed = ok<{ bots?: Bot[] } | Bot[]>('list bots', await api.botAccounts.listBots({ search: fleetAccount, limit: PAGE }));
  const bots = Array.isArray(listed) ? listed : listed.bots ?? [];
  const bot = bots.find((candidate) => candidate.external_id === fleetAccount);
  if (bot) fleetBots.set(fleetAccount, bot.id);
  return clientFor(bot?.id ?? await workflowBotId());
}

/** The moment a step ran, kept in the workflow's history. */
export async function stamp(): Promise<string> {
  return new Date().toISOString();
}

/** Resolve a need as the fleet whose machine served it. False when the need had already ended. */
export async function resolveNeedAs(fleetAccount: string, needId: string, payload: Record<string, unknown>): Promise<boolean> {
  const lt = await fleetClient(fleetAccount);
  const result: Result = await lt.escalations.resolve({ id: needId, resolverPayload: payload });
  return result.status < 400;
}

/**
 * Hold a need the fleet already holds for longer, adding facets to it, in one
 * guarded statement. False when the need has ended or another account holds it.
 */
export async function holdNeedAs(fleetAccount: string, needId: string, minutes: number, metadata: Record<string, unknown>): Promise<boolean> {
  const lt = await fleetClient(fleetAccount);
  const result: Result = await lt.escalations.claim({ id: needId, durationMinutes: minutes, metadata });
  return result.status < 400;
}

/** Keep one message on a need, as the fleet that holds it. False when the need takes no notes or has ended. */
export async function noteNeedAs(fleetAccount: string, needId: string, itemKey: string, payload: Record<string, unknown>): Promise<boolean> {
  const lt = await fleetClient(fleetAccount);
  const result: Result = await lt.escalations.accumulate({ id: needId, itemKey, payload: { ...payload, at: new Date().toISOString() } });
  return result.status < 400;
}

/** Whether a need already keeps a message under the key. */
export async function needHasNote(needId: string, itemKey: string): Promise<boolean> {
  const lt = clientFor(await workflowBotId());
  const result: Result = await lt.escalations.getItems({ id: needId });
  const items = (result.data as { items?: Array<{ itemKey: string }> } | undefined)?.items ?? [];
  return result.status < 400 && items.some((item) => item.itemKey === itemKey);
}

/** Give a claimed need back to its queue, as the fleet that holds it: only the holder may release. */
export async function releaseNeedAs(fleetAccount: string, needId: string): Promise<boolean> {
  const lt = await fleetClient(fleetAccount);
  const result: Result = await lt.escalations.release({ id: needId, quiet: true });
  return result.status < 400;
}

/** Find the pending need on a role that carries a facet value. */
export async function findNeed(role: string, facets: Record<string, string>): Promise<string | null> {
  return (await findNeedRow(role, facets))?.id ?? null;
}

/** The pending need on a role that carries a facet value, with its facets. */
export async function findNeedRow(role: string, facets: Record<string, string>): Promise<{ id: string; metadata: Record<string, any> } | null> {
  const lt = clientFor(await workflowBotId());
  const found = ok<unknown>('search needs', await lt.escalations.searchByFacets({ role, status: ESCALATION_STATUS.PENDING, facets, limit: 1 }));
  const row = rowsOf(found)[0];
  return row ? { id: row.id, metadata: row.metadata ?? {} } : null;
}

/** Cancel the pending need a unit has on one of the roles, which sends the unit to automated reviewing. False when it has none. */
export async function cancelNeedOf(unitId: string, roles: string[]): Promise<boolean> {
  const lt = clientFor(await workflowBotId());
  for (const role of roles) {
    const needId = await findNeed(role, { unitId });
    if (!needId) continue;
    const result: Result = await lt.escalations.cancel({ id: needId });
    return result.status < 400;
  }
  return false;
}

/** A machine that faulted loses the work it holds: every pending need it claimed on the role ends as lost. */
export async function loseNeedsOf(role: string, serialNumber: string, fleetAccount: string, code: string): Promise<number> {
  const lt = await fleetClient(fleetAccount);
  const found = ok<unknown>('search needs', await lt.escalations.searchByFacets({
    role,
    status: ESCALATION_STATUS.PENDING,
    facets: { serialNumber },
    limit: PAGE,
  }));
  let lost = 0;
  for (const row of rowsOf(found)) {
    const result: Result = await lt.escalations.resolve({ id: row.id, resolverPayload: { outcome: OUTCOME.LOST, code } });
    if (result.status < 400) lost++;
  }
  return lost;
}
