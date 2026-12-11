import { createClient, type LTClient } from '@hotmeshio/long-tail';

import { workflowBotId } from '../../config/workflow-bot';

type Result = { status: number; data?: unknown; error?: string };

let client: LTClient | undefined;

async function siteClient(): Promise<LTClient> {
  return client ??= createClient({ auth: { userId: await workflowBotId() } });
}

export type HandoffRow = Parameters<LTClient['escalations']['create']>[0] & { signal_key: string };

/**
 * Park a handoff the gateway sends to a machine: a printer's print job, or the
 * gantry's one action. Parked once per signal key, so a retried step finds the same row.
 */
export async function openHandoff(row: HandoffRow): Promise<{ id: string }> {
  const lt = await siteClient();
  const created: Result = await lt.escalations.create(row);
  if (created.status >= 400) throw new Error(`park handoff ${row.signal_key}: ${created.error ?? created.status}`);
  return { id: String((created.data as { id?: string })?.id ?? '') };
}

/** HTTP status of a cancel refused because the row already ended. */
const ALREADY_ENDED = 409;

/**
 * Withdraw a handoff the twin has given up on, so the gateway never holds or
 * sends it again. A handoff the machine already ended stays as it ended.
 */
export async function withdrawHandoff(id: string): Promise<boolean> {
  if (!id) return false;
  const lt = await siteClient();
  const cancelled: Result = await lt.escalations.cancel({ id });
  if (cancelled.status === ALREADY_ENDED) return false;
  if (cancelled.status >= 400) throw new Error(`withdraw handoff ${id}: ${cancelled.error ?? cancelled.status}`);
  return true;
}
