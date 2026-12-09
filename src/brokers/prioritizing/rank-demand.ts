import type { ManufacturingProfile } from '../../types/manufacturing';
import type { BrokerRow } from '../rows';

/** A request for printers, as the prioritizing broker reads it. */
export interface DemandRow {
  id: string;
  ownerId: string;
  printers: number;
  profile: ManufacturingProfile;
  /** Set for a unit's later print: its printer comes from its sales order's line. */
  lineId?: string;
  reprint: boolean;
  priority: number;
  createdAt: string;
}

export const demandOf = (row: BrokerRow): DemandRow => {
  const md = row.metadata ?? {};
  return {
    id: row.id,
    ownerId: String(md.ownerId ?? ''),
    printers: Math.max(1, Number(md.printers ?? 1)),
    profile: { printerModel: String(md.printerModel ?? ''), filament: String(md.filament ?? ''), nozzle: String(md.nozzle ?? '') },
    ...(md.lineId ? { lineId: String(md.lineId) } : {}),
    reprint: md.reprint === true,
    priority: Number(row.priority ?? 3),
    createdAt: String(row.created_at ?? ''),
  };
};

const byUrgency = (a: DemandRow, b: DemandRow) =>
  Number(b.reprint) - Number(a.reprint) || a.priority - b.priority || a.createdAt.localeCompare(b.createdAt);

/** The order demand is served in: reprints first, then priority, then the oldest. */
export function rankDemand(demand: DemandRow[]): DemandRow[] {
  return [...demand].sort(byUrgency);
}

/** The lines a demand may be served on: its own line once it has one, else every line the site runs. */
export function linesFor(demand: DemandRow, lines: string[]): string[] {
  return demand.lineId ? [demand.lineId] : lines;
}
