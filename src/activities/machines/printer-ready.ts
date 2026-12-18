import { randomUUID } from 'node:crypto';

import { Machines } from '@hotmeshio/long-tail';

import { mqttPublish } from '../../brokers/conveyor/mqtt-publish';
import { MESSAGE, SPEC_CHANNEL, specTopic, stationMessage } from '../../fleets/spec';
import { printerLocation, printerUuid } from '../../floor/printer-identity';
import { log } from '../../lib/logger';
import { loadConfig, loadMachineMqtt, topicRoots } from '../../modules/config';
import { FLEET, LINE_DEFAULT, LOG_EVENTS } from '../../modules/constants';
import { readMachine } from './fleet';

/** Who publishes a printer's readiness on the machine contract. */
export const READY_PUBLISHER = 'longtail';

let publish: ReturnType<typeof mqttPublish> | undefined;

function publisher(): ReturnType<typeof mqttPublish> {
  const config = loadConfig();
  return publish ??= mqttPublish({ siteId: config.siteId, nodeId: config.nodeId }, new Machines.MqttMachineLink(loadMachineMqtt()), 'printer-ready');
}

/** A printer's `ready_for_work`, as Long Tail logs it for the line (CR-16): it names the printer, its line and where it is installed, and schedules nothing. */
export function readyMessage(siteId: string, lineId: string, serialNumber: string, location: string, timezone: string, at = new Date()): { topic: string; payload: string } {
  const machineId = printerUuid(serialNumber);
  const scope = { siteId, lineId, machineId, timezone, stationId: location, recipeId: null };
  const message = { ...stationMessage(MESSAGE.READY_FOR_WORK, scope, { messageId: randomUUID(), at }, { carrier_id: null }), publisher_id: READY_PUBLISHER };
  return { topic: specTopic(topicRoots().spec, { siteId, lineId, address: machineId }, SPEC_CHANNEL.EVENTS), payload: JSON.stringify(message) };
}

/** Publish one `ready_for_work` for a printer that has just come back to idle. A log line: a failed publish is logged, never raised. */
export async function announcePrinterReady(serialNumber: string, machineId: string): Promise<void> {
  try {
    const config = loadConfig();
    const def = await readMachine(FLEET.PRINTER, machineId);
    const position = Number((def?.attributes as Record<string, unknown> | undefined)?.position ?? 0);
    const { topic, payload } = readyMessage(config.siteId, def?.line ?? LINE_DEFAULT, serialNumber, printerLocation(def?.line, position), config.line.timezone);
    await publisher()(topic, payload);
  } catch (err) {
    log(LOG_EVENTS.PRINTER_READY_UNSENT, { machineId, reason: err instanceof Error ? err.message : String(err) });
  }
}
