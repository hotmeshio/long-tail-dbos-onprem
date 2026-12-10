/**
 * The mock floor's conveyor. A plate whose station need is parked and
 * unclaimed is on the conveyor heading into that station; the site's conveyor
 * broker tells that station's mock when it reaches the entry, and the station
 * scans it in. A real station's own reader sees the plate, so this topic is the
 * mock's alone and sits off the line spec.
 */
export const CONVEYOR_TOPIC_ROOT = 'sim/v1';

export const conveyorTopic = (siteId: string, process: string) => `${CONVEYOR_TOPIC_ROOT}/${siteId}/conveyor/${process}`;

/** A plate at a station's entry: the need it heads for, the unit it carries, and which print of the unit it is. */
export interface ConveyorArrival {
  carrierId: string;
  needId: string;
  unitId?: string;
  attempt?: number;
}
