import { conditional } from '@hotmeshio/long-tail-dbos';

import { ESCALATION_SUBTYPE, ESCALATION_TYPE, ROLE, WAIT_TIMEOUT } from '../modules/constants';
import type { ManufacturingProfile } from '../types/manufacturing';

/** What a reservation request asks for: so many printers with the profile, on a line when it is bound to one. */
export interface Demand {
  /** The sales order or unit asking. */
  ownerId: string;
  salesOrderId: string;
  printers: number;
  profile: ManufacturingProfile;
  /** The line the printers must be on. A sales order names the line that makes it; its units' later prints stay on it. */
  line?: string;
  reprint: boolean;
}

/** What the prioritizing broker resolves a request with. */
export interface Reservation {
  line: string;
  printers: string[];
}

const isSalesOrder = (demand: Demand) => demand.ownerId === demand.salesOrderId;
const subtypeOf = (demand: Demand) => (isSalesOrder(demand) ? ESCALATION_SUBTYPE.SALES_ORDER : ESCALATION_SUBTYPE.UNIT);

/** How a request reads: `S-1002 needs 3 printers (P1S, PLA) on line-02`, `T-8410-1 needs a printer on line-01`. */
export function demandDescription(demand: Demand): string {
  const { printerModel, filament } = demand.profile;
  const on = demand.line ? ` on ${demand.line}` : '';
  if (!isSalesOrder(demand)) return `${demand.ownerId} needs a printer${on}${demand.reprint ? ' (reprint)' : ''}`;
  return `${demand.ownerId} needs ${demand.printers === 1 ? 'a printer' : `${demand.printers} printers`} (${printerModel}, ${filament})${on}`;
}

/**
 * Park a reservation request in prioritizing and wait for the prioritizing
 * broker, which reserves the printers all or none on one line and resolves
 * the request with them. Sales orders and units compete in the same queue.
 */
export function prioritize(key: string, demand: Demand) {
  return conditional<Reservation>(key, {
    role: ROLE.PRIORITIZING,
    type: ESCALATION_TYPE.DEMAND,
    subtype: subtypeOf(demand),
    description: demandDescription(demand),
    priority: demand.reprint ? 2 : 3,
    metadata: {
      ownerId: demand.ownerId,
      salesOrderId: demand.salesOrderId,
      printers: demand.printers,
      ...demand.profile,
      ...(demand.line ? { line: demand.line } : {}),
      reprint: demand.reprint,
    },
    signalKey: key,
    timeout: WAIT_TIMEOUT.OPERATOR,
  });
}
