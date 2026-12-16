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
  /** What the row's form reads besides its metadata, as JSON. */
  envelope?: string | Record<string, unknown> | null;
}

/** A row's envelope as an object; empty when it has none or it is not JSON. */
export function envelopeOf(row: BrokerRow): Record<string, unknown> {
  if (!row.envelope) return {};
  if (typeof row.envelope === 'object') return row.envelope;
  try {
    const parsed = JSON.parse(row.envelope);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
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
  return Machines.controllerName(String(md.siteId ?? ''), String(Machines.rowFleetId(md) ?? ''));
}
