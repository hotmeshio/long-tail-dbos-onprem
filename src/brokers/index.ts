import type { LTBrokerConfig } from '@hotmeshio/long-tail';

import { BROKER, ROLE } from '../modules/constants';
import { matchPrinting } from './match-printing';
import { pullOrders } from './pull-orders';
import { sequenceGantry } from './sequence-gantry';

export { configureIntake } from './pull-orders';

const INTAKE_EVERY = '15s';

/** The site's brokers: each wakes when a row changes on the queues it reads. */
export const brokers: LTBrokerConfig[] = [
  { name: BROKER.PRINTING, run: matchPrinting, roles: [ROLE.PRINTING, ROLE.PRINTERS] },
  { name: BROKER.GANTRY, run: sequenceGantry, roles: [ROLE.HARVESTING, ROLE.PLATING, ROLE.GANTRY] },
  { name: BROKER.INTAKE, run: pullOrders, every: INTAKE_EVERY },
];
