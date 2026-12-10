import { Machines, type MachineLink } from '@hotmeshio/long-tail';

import { CONVEYOR_TOPIC_ROOT } from '../../floor/conveyor';
import type { ConveyorPublish } from './move-conveyor';

/** Publishes to the mock floor over MQTT, connecting on first use and again after a failed connect. */
export function mqttPublish(siteId: string, link: MachineLink): ConveyorPublish {
  const clientId = `${siteId}-conveyor`;
  const will = { topic: `${CONVEYOR_TOPIC_ROOT}/${siteId}/conveyor/status`, payload: 'offline', retain: false };
  let connecting: Promise<void> | undefined;
  return async (topic, payload) => {
    if (!link.connected) {
      connecting ??= link.connect({ clientId, will }).catch((err) => {
        connecting = undefined;
        throw err;
      });
      await connecting;
    }
    await link.publish(topic, payload, { qos: Machines.QOS.RELIABLE, retain: false });
  };
}
