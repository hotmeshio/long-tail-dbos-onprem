import { Machines, type LTBrokerConfig } from '@hotmeshio/long-tail';

import { BROKER, FLEET, ROLE } from '../modules/constants';
import { pullOrders } from './cloud-intake';
import { sequenceGantry } from './gantry';
import { prioritizeDemand } from './prioritizing';
import { matchPrinting } from './printing';

export { configureIntake } from './cloud-intake';

const INTAKE_EVERY = '15s';

/**
 * The site's brokers: each wakes when a row changes on the queues it reads.
 * The prioritizing and printing brokers act as the printer fleet, so a
 * printer's reservation and its print are held by the account its gateway uses.
 */
export function siteBrokers(site: { siteId: string; lines: string[] }): LTBrokerConfig[] {
  const printerFleet = Machines.controllerName(site.siteId, FLEET.PRINTER);
  return [
    { name: BROKER.PRIORITIZING, run: prioritizeDemand(site.lines), roles: [ROLE.PRIORITIZING, ROLE.PRINTER], executeAs: printerFleet },
    { name: BROKER.PRINTING, run: matchPrinting, roles: [ROLE.PRINTING, ROLE.PRINTER], executeAs: printerFleet },
    { name: BROKER.GANTRY, run: sequenceGantry, roles: [ROLE.HARVESTING, ROLE.PLATING, ROLE.GANTRY] },
    { name: BROKER.INTAKE, run: pullOrders, every: INTAKE_EVERY },
  ];
}
