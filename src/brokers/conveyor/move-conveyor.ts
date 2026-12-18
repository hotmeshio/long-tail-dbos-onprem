import type { BrokerContext, BrokerPass } from '@hotmeshio/long-tail';

import { nestCarriers } from '../../activities/gantry/nest';
import { conveyorTopic } from '../../floor/conveyor';
import { ESCALATION_STATUS, ROLE, ROW_TYPE } from '../../modules/constants';
import { runningTrials } from '../crew/trials';
import { rowsOf, type BrokerRow } from '../rows';
import { arrivals } from './arrivals';

const PAGE = 50;
/** The station queues a plate rides the conveyor toward. */
export const CONVEYOR_ROLES = [ROLE.MOUNTING, ROLE.EDGING, ROLE.INSPECTING];
/** What the conveyor reads: the station queues, and the trials, whose pace sets their plates' ride. */
export const CONVEYOR_READS = [...CONVEYOR_ROLES, ROLE.TRIALS];

/** Sends one message to the mock floor; a retained one waits for machines that connect later. */
export type ConveyorPublish = (topic: string, payload: string, retain?: boolean) => Promise<void>;

export interface ConveyorSettings {
  siteId: string;
  /** How long a plate rides to its station before it arrives; a trial's plate rides at its trial's pace. */
  minAgeSeconds: number;
  publish: ConveyorPublish;
  now?: () => number;
  /** The plates still in a gantry's nest: none of them is on the conveyor yet. */
  inNests?: () => Promise<Set<string>>;
}

/**
 * Deliver each plate to its station. Reads each station's unclaimed needs, oldest
 * first, and tells the station a plate has reached its entry once its need is
 * `minAgeSeconds` old, or its trial's ride when it carries a trial's unit. A
 * plate still in the gantry's nest has not reached the conveyor, so it waits
 * for its `product_exit`.
 * The station scans the plate and the site claims the need, so a need still
 * unclaimed on a later pass is sent again.
 */
export function moveConveyor(settings: ConveyorSettings) {
  const now = settings.now ?? Date.now;
  const inNests = settings.inNests ?? nestCarriers;
  return async ({ lt, signal }: BrokerContext): Promise<BrokerPass> => {
    const reads = await Promise.all(CONVEYOR_ROLES.map((role) => lt.escalations.searchByFacets({
      role,
      types: [ROW_TYPE.NEED],
      status: ESCALATION_STATUS.PENDING,
      available: true,
      orderBy: [{ field: 'created_at', direction: 'asc' }],
      limit: PAGE,
    })));
    const nested = await inNests();
    const rows = reads.flatMap(rowsOf).filter((row) => !nested.has(String(row.metadata?.carrierId ?? '')));
    const trials = await runningTrials(lt);
    const rideOf = (row: BrokerRow) => {
      const pace = trials.bySalesOrder.get(String(row.metadata?.salesOrderId ?? ''))?.pace;
      return (pace ? pace.conveyorSeconds : settings.minAgeSeconds) * 1000;
    };
    const arriving = arrivals(rows, now(), rideOf);
    let sent = 0;
    for (const { process, ...arrival } of arriving) {
      if (signal.aborted) break;
      await settings.publish(conveyorTopic(settings.siteId, process), JSON.stringify(arrival));
      sent += 1;
    }
    return { counts: { riding: rows.length - arriving.length, arrived: sent, nested: nested.size } };
  };
}
