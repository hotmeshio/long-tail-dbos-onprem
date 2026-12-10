import { Machines } from '@hotmeshio/long-tail';

/** An escalation as a broker reads it. */
export interface BrokerRow {
  id: string;
  role?: string;
  priority?: number;
  created_at?: string;
  signal_key?: string | null;
  metadata?: Record<string, unknown> | null;
  /** The data the wait was opened with, as JSON. */
  escalation_payload?: string | null;
}

/** The rows in a list or search result. A failed read is an error. */
export function rowsOf(result: { status: number; data?: unknown; error?: string }): BrokerRow[] {
  if (result.status >= 400) throw new Error(`read escalations: ${result.error ?? result.status}`);
  const { data } = result;
  if (Array.isArray(data)) return data as BrokerRow[];
  return (data as { escalations?: BrokerRow[] } | undefined)?.escalations ?? [];
}

/** The account of the fleet a machine's row belongs to. */
export function fleetAccountOf(row: BrokerRow): string {
  const md = row.metadata ?? {};
  return Machines.controllerName(String(md.siteId ?? ''), String(md.fleetId ?? md.lineId ?? ''));
}
