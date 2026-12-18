import { Machines, type LinkConnectOptions, type MachineLink } from '@hotmeshio/long-tail';
import { describe, expect, it, vi } from 'vitest';

import { mqttPublish } from '../../../../src/brokers/conveyor';

function fakeLink(failConnects = 0) {
  let connected = false;
  let failures = failConnects;
  return {
    get connected() { return connected; },
    connect: vi.fn(async (_opts: LinkConnectOptions) => {
      if (failures-- > 0) throw new Error('broker away');
      connected = true;
    }),
    publish: vi.fn(async (_topic: string, _payload: string, _opts: Parameters<MachineLink['publish']>[2]) => undefined),
    subscribe: vi.fn(async () => undefined),
    disconnect: vi.fn(async () => undefined),
  };
}

const NODE = { siteId: 'site-1', nodeId: 'node-1' };

describe('mqttPublish', () => {
  it('connects once as this node\'s conveyor, then publishes each message reliably', async () => {
    const link = fakeLink();
    const publish = mqttPublish(NODE, link);
    await publish('sim/v1/site-1/conveyor/trimming', '{"carrierId":"PL-1"}');
    await publish('sim/v1/site-1/conveyor/covering', '{"carrierId":"PL-2"}');
    expect(link.connect).toHaveBeenCalledTimes(1);
    expect(link.connect).toHaveBeenCalledWith({ clientId: 'site-1-node-1-conveyor', will: { topic: 'sim/v1/site-1/conveyor/status', payload: 'offline', retain: false } });
    expect(link.publish).toHaveBeenCalledWith('sim/v1/site-1/conveyor/trimming', '{"carrierId":"PL-1"}', { qos: Machines.QOS.RELIABLE, retain: false });
    expect(link.publish).toHaveBeenCalledTimes(2);
  });

  it('connects again on the next message after a failed connect', async () => {
    const link = fakeLink(1);
    const publish = mqttPublish(NODE, link);
    await expect(publish('t', 'p')).rejects.toThrow('broker away');
    expect(link.publish).not.toHaveBeenCalled();
    await publish('t', 'p');
    expect(link.connect).toHaveBeenCalledTimes(2);
    expect(link.publish).toHaveBeenCalledTimes(1);
  });

  it('connects under its own name and retains when asked', async () => {
    const link = fakeLink();
    const publish = mqttPublish(NODE, link, 'trials');
    await publish('sim/v1/site-1/trials/T-1', '{"trialId":"T-1"}', true);
    expect(link.connect).toHaveBeenCalledWith({ clientId: 'site-1-node-1-trials', will: { topic: 'sim/v1/site-1/trials/status', payload: 'offline', retain: false } });
    expect(link.publish).toHaveBeenCalledWith('sim/v1/site-1/trials/T-1', '{"trialId":"T-1"}', { qos: Machines.QOS.RELIABLE, retain: true });
  });

  it('shares one connect between messages sent together', async () => {
    const link = fakeLink();
    const publish = mqttPublish(NODE, link);
    await Promise.all([publish('a', '1'), publish('b', '2')]);
    expect(link.connect).toHaveBeenCalledTimes(1);
    expect(link.publish).toHaveBeenCalledTimes(2);
  });
});
