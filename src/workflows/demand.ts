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
  /** Set once a sales order has a line: its units' later prints stay on it. */
  lineId?: string;
  reprint: boolean;
}

/** What the prioritizing broker resolves a request with. */
export interface Reservation {
  lineId: string;
  printers: string[];
}

const subtypeOf = (demand: Demand) => (demand.lineId ? ESCALATION_SUBTYPE.UNIT : ESCALATION_SUBTYPE.SALES_ORDER);

/** How a request reads: `S-1001 needs 3 printers (P1S, PLA)`, `T-8410-1 needs a printer on line-01`. */
export function demandDescription(demand: Demand): string {
  const { printerModel, filament } = demand.profile;
  if (demand.lineId) return `${demand.ownerId} needs a printer on ${demand.lineId}${demand.reprint ? ' (reprint)' : ''}`;
  return `${demand.ownerId} needs ${demand.printers === 1 ? 'a printer' : `${demand.printers} printers`} (${printerModel}, ${filament})`;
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
      ...(demand.lineId ? { lineId: demand.lineId } : {}),
      reprint: demand.reprint,
    },
    signalKey: key,
    timeout: WAIT_TIMEOUT.OPERATOR,
  });
}
