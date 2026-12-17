import { createClient } from '@hotmeshio/long-tail';

import { workflowBotId } from '../../config/workflow-bot';
import { ESCALATION_STATUS, ROLE } from '../../modules/constants';
import { FRAME_VERDICT, WALK_MINUTES } from '../../modules/manual-line';

/** One frame print of the set, waiting on its printer: the harvest row its printer parks is found by both. */
export interface FramePrinted { unitId: string; attempt: number }

/** How the walk stands: frames not yet answered, and frames turned down with the reason given. */
export interface HarvestRead {
  pending: string[];
  failed: string[];
  reasons: Record<string, string>;
}

interface FrameRow {
  id: string;
  status: string;
  created_at?: string;
  metadata?: Record<string, unknown> | null;
  resolver_payload?: string | Record<string, unknown> | null;
}

const PAGE = 100;
/** How often, a second apart, the start looks for frame rows their printers are still opening. */
const LOOKS = 10;
const LOOK_MS = 1_000;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const client = async () => createClient({ auth: { userId: await workflowBotId() } });
type Lt = Awaited<ReturnType<typeof client>>;

function payloadOf(row: FrameRow): Record<string, unknown> {
  const raw = row.resolver_payload;
  if (!raw) return {};
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** Every frame row of the set, in any status. */
async function frameRows(lt: Lt, salesOrderId: string): Promise<FrameRow[]> {
  const found = await lt.escalations.searchByFacets({ role: ROLE.PRINT_HARVESTING, facets: { salesOrderId }, limit: PAGE });
  if (found.status >= 400) throw new Error(`read the frames of ${salesOrderId}: ${found.error ?? found.status}`);
  const data = found.data as FrameRow[] | { escalations?: FrameRow[] } | undefined;
  return Array.isArray(data) ? data : data?.escalations ?? [];
}

/** The latest row of each print: a printer that parked the same print twice keeps only its last. */
function latestRowOf(rows: FrameRow[], print: FramePrinted): FrameRow | undefined {
  return rows
    .filter((row) => row.metadata?.unitId === print.unitId && Number(row.metadata?.attempt) === print.attempt)
    .sort((a, b) => Date.parse(b.created_at ?? '') - Date.parse(a.created_at ?? ''))[0];
}

/**
 * Claim every frame of the set for the person who started its harvest. A
 * printer parks its frame's row as its print ends, a moment after the set
 * learns the print is done, so the start looks again for a few seconds until
 * every frame has its row. Returns how many rows were claimed.
 */
export async function claimFrames(input: { salesOrderId: string; prints: FramePrinted[]; walker: string }): Promise<number> {
  const lt = await client();
  for (let look = 1; look <= LOOKS; look++) {
    const rows = await frameRows(lt, input.salesOrderId);
    if (input.prints.every((print) => latestRowOf(rows, print))) break;
    if (look < LOOKS) await pause(LOOK_MS);
  }
  const result = await lt.escalations.bulkAssign({
    query: { role: ROLE.PRINT_HARVESTING, facets: { salesOrderId: input.salesOrderId } },
    targetUserId: input.walker,
    durationMinutes: WALK_MINUTES,
  });
  if (result.status >= 400) throw new Error(`claim the frames of ${input.salesOrderId}: ${result.error ?? result.status}`);
  return Number((result.data as { assigned?: number } | undefined)?.assigned ?? 0);
}

/**
 * Read the walk: each print's row answered good, answered bad, or not yet
 * answered. A row that was cancelled or expired never reached the bag, so its
 * frame counts as bad; a print whose row has yet to open is still pending.
 */
export async function readHarvest(input: { salesOrderId: string; prints: FramePrinted[] }): Promise<HarvestRead> {
  const rows = await frameRows(await client(), input.salesOrderId);
  const read: HarvestRead = { pending: [], failed: [], reasons: {} };
  for (const print of input.prints) {
    const row = latestRowOf(rows, print);
    if (!row || row.status === ESCALATION_STATUS.PENDING) {
      read.pending.push(print.unitId);
      continue;
    }
    const answer = payloadOf(row);
    if (row.status === ESCALATION_STATUS.RESOLVED && answer.frame !== FRAME_VERDICT.BAD) continue;
    read.failed.push(print.unitId);
    read.reasons[print.unitId] = typeof answer.failReason === 'string' && answer.failReason ? answer.failReason : row.status;
  }
  return read;
}

/** Cancel every frame row of the set still open. Each printer then goes to servicing, since its frame may still be aboard. Returns how many were cancelled. */
export async function withdrawFrames(input: { salesOrderId: string }): Promise<number> {
  const lt = await client();
  const open = (await frameRows(lt, input.salesOrderId)).filter((row) => row.status === ESCALATION_STATUS.PENDING);
  let cancelled = 0;
  for (const row of open) {
    const result = await lt.escalations.cancel({ id: row.id });
    if (result.status < 400) cancelled += 1;
  }
  return cancelled;
}
