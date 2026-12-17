import { Machines, type MachineLink } from '@hotmeshio/long-tail';

import { CONVEYOR_TOPIC_ROOT } from '../../floor/conveyor';
import type { ConveyorPublish } from './move-conveyor';

/** Who publishes: the site, and the node it runs on, so two nodes never share a client id. */
export interface PublishingNode {
  siteId: string;
  nodeId: string;
}

/**
 * Publishes to the mock floor over MQTT as `<site>-<node>-<name>`, connecting on
 * first use and again after a failed connect. A retained message stays for
 * machines that connect later.
 */
export function mqttPublish({ siteId, nodeId }: PublishingNode, link: MachineLink, name = 'conveyor'): ConveyorPublish {
  const clientId = `${siteId}-${nodeId}-${name}`;
  const will = { topic: `${CONVEYOR_TOPIC_ROOT}/${siteId}/${name}/status`, payload: 'offline', retain: false };
  let connecting: Promise<void> | undefined;
  return async (topic, payload, retain = false) => {
    if (!link.connected) {
      connecting ??= link.connect({ clientId, will }).catch((err) => {
        connecting = undefined;
        throw err;
      });
      await connecting;
    }
    await link.publish(topic, payload, { qos: Machines.QOS.RELIABLE, retain });
  };
}
