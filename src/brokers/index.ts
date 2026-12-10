import { Machines, type LTBrokerConfig } from '@hotmeshio/long-tail';

import type { ConveyorConfig } from '../modules/config';
import { BROKER, FLEET, ROLE } from '../modules/constants';
import { pullOrders } from './cloud-intake';
import { CONVEYOR_ROLES, moveConveyor, mqttPublish } from './conveyor';
import { sequenceGantry } from './gantry';
import { prioritizeDemand } from './prioritizing';
import { matchPrinting } from './printing';

export { configureIntake } from './cloud-intake';

const INTAKE_EVERY = '15s';
/** How often the conveyor looks for plates that have reached their station, between the wakes a station need gives it. */
const CONVEYOR_EVERY = '5s';
const CONVEYOR_MQTT_VERSION = 5;

/**
 * The site's brokers: each wakes when a row changes on the queues it reads.
 * The prioritizing and printing brokers act as the printer fleet, so a
 * printer's reservation and its print are held by the account its gateway uses.
 * A site playing the mock floor runs the conveyor too.
 */
export function siteBrokers(site: { siteId: string; lines: string[]; conveyor?: ConveyorConfig }): LTBrokerConfig[] {
  const printerFleet = Machines.controllerName(site.siteId, FLEET.PRINTER);
  const brokers: LTBrokerConfig[] = [
    { name: BROKER.PRIORITIZING, run: prioritizeDemand(site.lines), roles: [ROLE.PRIORITIZING, ROLE.PRINTER], executeAs: printerFleet },
    { name: BROKER.PRINTING, run: matchPrinting, roles: [ROLE.PRINTING, ROLE.PRINTER], executeAs: printerFleet },
    { name: BROKER.GANTRY, run: sequenceGantry, roles: [ROLE.HARVESTING, ROLE.PLATING, ROLE.GANTRY] },
    { name: BROKER.INTAKE, run: pullOrders, every: INTAKE_EVERY },
  ];
  if (!site.conveyor) return brokers;
  const publish = mqttPublish(site.siteId, new Machines.MqttMachineLink({ url: site.conveyor.mqttUrl, protocolVersion: CONVEYOR_MQTT_VERSION }));
  const run = moveConveyor({ siteId: site.siteId, minAgeSeconds: site.conveyor.minAgeSeconds, publish });
  return [...brokers, { name: BROKER.CONVEYOR, run, roles: CONVEYOR_ROLES, every: CONVEYOR_EVERY }];
}
