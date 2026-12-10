import type { ConveyorArrival } from '../../floor/conveyor';
import type { BrokerRow } from '../rows';

/** A plate at a station's entry, and the station's process. */
export interface Arrival extends ConveyorArrival {
  process: string;
}

/**
 * The plates that have reached their station: each unclaimed need that names
 * its plate and has waited at least the time its ride takes, the same for
 * every need or one per need.
 */
export function arrivals(rows: BrokerRow[], now: number, rideMs: number | ((row: BrokerRow) => number)): Arrival[] {
  const rideOf = typeof rideMs === 'number' ? () => rideMs : rideMs;
  return rows.flatMap((row) => {
    const carrierId = row.metadata?.carrierId;
    const createdAt = Date.parse(row.created_at ?? '');
    if (typeof carrierId !== 'string' || !carrierId || !row.role || !(now - createdAt >= rideOf(row))) return [];
    const { unitId, attempt } = row.metadata ?? {};
    return [{
      process: row.role, carrierId, needId: row.id,
      ...(typeof unitId === 'string' ? { unitId } : {}),
      ...(typeof attempt === 'number' ? { attempt } : {}),
    }];
  });
}
