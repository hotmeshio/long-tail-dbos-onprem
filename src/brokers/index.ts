import { Machines, type LTBrokerConfig } from '@hotmeshio/long-tail';

import type { ConveyorConfig } from '../modules/config';
import { BROKER, FLEET, ROLE, type FleetId } from '../modules/constants';
import { pullOrders } from './cloud-intake';
import { CONVEYOR_READS, moveConveyor, mqttPublish } from './conveyor';
import { MANUAL_CREW_ROLES, PACKING_ROLES, REVIEWING_ROLES, SERVICING_ROLES, packUnits, reviewUnits, serviceMachines, workSets } from './crew';
import { sequenceGantry } from './gantry';
import { prioritizeDemand } from './prioritizing';
import { matchPrinting } from './printing';

export { configureIntake } from './cloud-intake';

const INTAKE_EVERY = '15s';
/** How often the conveyor looks for plates that have reached their station, between the wakes a station need gives it. */
const CONVEYOR_EVERY = '5s';
/** How often the crew looks for rows that have waited their time, between the wakes a row change gives them. */
const CREW_EVERY = '5s';

/**
 * The governors of the site's fleets, each acting as its fleet's account. The
 * printers' governors reserve printers for demand and bind each print, so a
 * printer's reservation and its print are held by the account its gateway
 * uses; the gantry's sends it to the printer that has waited longest.
 */
export function fleetGovernors(site: { lines: string[] }): Partial<Record<FleetId, LTBrokerConfig[]>> {
  return {
    [FLEET.PRINTER]: [
      { name: BROKER.PRIORITIZING, run: prioritizeDemand(site.lines), roles: [ROLE.PRIORITIZING, ROLE.PRINTER] },
      { name: BROKER.PRINTING, run: matchPrinting, roles: [ROLE.PRINTING, ROLE.PRINTER] },
    ],
    [FLEET.GANTRY]: [{ name: BROKER.GANTRY, run: sequenceGantry, roles: [ROLE.HARVESTING, ROLE.PLATING, ROLE.GANTRY] }],
  };
}

/**
 * The site's own brokers, beside its fleets' governors: each wakes when a row
 * changes on the queues it reads. A site playing the mock floor runs the
 * conveyor too, and the crew that packs, reviews and services for its trials
 * and works the manual line's sets.
 */
export function siteBrokers(site: { siteId: string; nodeId: string; conveyor?: ConveyorConfig }): LTBrokerConfig[] {
  const brokers: LTBrokerConfig[] = [{ name: BROKER.INTAKE, run: pullOrders, every: INTAKE_EVERY }];
  if (!site.conveyor) return brokers;
  const publish = mqttPublish(site, new Machines.MqttMachineLink(site.conveyor.mqtt));
  const run = moveConveyor({ siteId: site.siteId, minAgeSeconds: site.conveyor.minAgeSeconds, publish });
  return [
    ...brokers,
    { name: BROKER.CONVEYOR, run, roles: CONVEYOR_READS, every: CONVEYOR_EVERY },
    { name: BROKER.PACKING, run: packUnits(), roles: PACKING_ROLES, every: CREW_EVERY },
    { name: BROKER.REVIEWING, run: reviewUnits(), roles: REVIEWING_ROLES, every: CREW_EVERY },
    { name: BROKER.SERVICING, run: serviceMachines(), roles: SERVICING_ROLES, every: CREW_EVERY },
    { name: BROKER.MANUAL, run: workSets(), roles: MANUAL_CREW_ROLES, every: CREW_EVERY },
  ];
}
