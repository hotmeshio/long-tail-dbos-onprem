import { createClient, type LTClient } from '@hotmeshio/long-tail';

import { workflowBotId } from '../../config/workflow-bot';

type Result = { status: number; data?: unknown; error?: string };

let client: LTClient | undefined;

async function siteClient(): Promise<LTClient> {
  return client ??= createClient({ auth: { userId: await workflowBotId() } });
}

/**
 * Park a printer's print job: the handoff the gateway sends as the print
 * request and resolves when the printer finishes. Parked once per signal key,
 * so a retried step finds the same row.
 */
export type PrintJobRow = Parameters<LTClient['escalations']['create']>[0] & { signal_key: string };

export async function openPrintJob(row: PrintJobRow): Promise<{ id: string }> {
  const lt = await siteClient();
  const created: Result = await lt.escalations.create(row);
  if (created.status >= 400) throw new Error(`park print job ${row.signal_key}: ${created.error ?? created.status}`);
  return { id: String((created.data as { id?: string })?.id ?? '') };
}
