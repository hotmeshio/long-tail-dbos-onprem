import { Machines } from '@hotmeshio/long-tail';

type MemoryBroker = InstanceType<typeof Machines.MemoryBroker>;

/** Bridge sessions on one in-memory broker: the device's broker and the site's are the same broker under different topics. */
export function memoryBridgeSessions(broker: MemoryBroker): Machines.OpenBridgeSession {
  return async (_endpoint, clientId, opts) => {
    const link = new Machines.MemoryMachineLink(broker);
    await link.connect({ clientId: `${clientId}-${Math.random().toString(36).slice(2, 8)}`, will: opts.will ?? { topic: `${clientId}/gone`, payload: '', retain: false } });
    return {
      get connected() { return link.connected; },
      publish: (topic, payload, qos, retain = false) => link.publish(topic, payload, { qos, retain }),
      subscribe: (filter, handler) => link.subscribe(filter, handler),
      onStatus: () => undefined,
      close: (graceful) => link.disconnect(graceful),
    };
  };
}

/** The printers' connector on an in-memory broker, leading at once. */
export function memoryBridge(broker: MemoryBroker, devices: Machines.BridgedDevice[]): InstanceType<typeof Machines.DeviceBridge> {
  return new Machines.DeviceBridge({
    site: { url: 'memory://site', protocolVersion: 4 },
    devices,
    leadershipKey: 'test-bridge',
    clientIdPrefix: 'test-bridge',
    leadership: Machines.HELD_LEADERSHIP,
    open: memoryBridgeSessions(broker),
    log: { info: () => undefined, warn: () => undefined, error: () => undefined },
  });
}
