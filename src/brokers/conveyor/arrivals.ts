import type { ConveyorArrival } from '../../floor/conveyor';
import type { BrokerRow } from '../rows';

/** A plate at a station's entry, and the station's process. */
export interface Arrival extends ConveyorArrival {
  process: string;
}

/**
 * The plates that have reached their station: each unclaimed need that names
 * its plate and has waited at least `minAgeMs`, the time the ride takes.
 */
export function arrivals(rows: BrokerRow[], now: number, minAgeMs: number): Arrival[] {
  return rows.flatMap((row) => {
    const carrierId = row.metadata?.carrierId;
    const createdAt = Date.parse(row.created_at ?? '');
    if (typeof carrierId !== 'string' || !carrierId || !row.role || !(now - createdAt >= minAgeMs)) return [];
    const unitId = row.metadata?.unitId;
    return [{ process: row.role, carrierId, needId: row.id, ...(typeof unitId === 'string' ? { unitId } : {}) }];
  });
}
