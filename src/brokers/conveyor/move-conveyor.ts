import type { BrokerContext, BrokerPass } from '@hotmeshio/long-tail';

import { conveyorTopic } from '../../floor/conveyor';
import { ESCALATION_STATUS, ROLE, ROW_TYPE } from '../../modules/constants';
import { rowsOf } from '../rows';
import { arrivals } from './arrivals';

const PAGE = 50;
/** The station queues a plate rides the conveyor toward. */
export const CONVEYOR_ROLES = [ROLE.EDGING, ROLE.MOUNTING, ROLE.INSPECTING];

/** Sends one message to the mock floor. */
export type ConveyorPublish = (topic: string, payload: string) => Promise<void>;

export interface ConveyorSettings {
  siteId: string;
  /** How long a plate rides to its station before it arrives. */
  minAgeSeconds: number;
  publish: ConveyorPublish;
  now?: () => number;
}

/**
 * Deliver each plate to its station. Reads each station's unclaimed needs, oldest
 * first, and tells the station a plate has reached its entry once its need is
 * `minAgeSeconds` old. The station scans the plate and the site claims the
 * need, so a need still unclaimed on a later pass is sent again.
 */
export function moveConveyor(settings: ConveyorSettings) {
  const now = settings.now ?? Date.now;
  return async ({ lt, signal }: BrokerContext): Promise<BrokerPass> => {
    const reads = await Promise.all(CONVEYOR_ROLES.map((role) => lt.escalations.searchByFacets({
      role,
      types: [ROW_TYPE.NEED],
      status: ESCALATION_STATUS.PENDING,
      available: true,
      orderBy: [{ field: 'created_at', direction: 'asc' }],
      limit: PAGE,
    })));
    const rows = reads.flatMap(rowsOf);
    const arriving = arrivals(rows, now(), settings.minAgeSeconds * 1000);
    let sent = 0;
    for (const { process, ...arrival } of arriving) {
      if (signal.aborted) break;
      await settings.publish(conveyorTopic(settings.siteId, process), JSON.stringify(arrival));
      sent += 1;
    }
    return { counts: { riding: rows.length - arriving.length, arrived: sent } };
  };
}
