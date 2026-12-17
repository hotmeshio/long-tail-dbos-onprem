import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { POWER, PowerSwitch, powerTopic } from '../../../mock/power';
import { LOG_EVENTS } from '../../../src/modules/constants';
import { spyOnLog } from '../../helpers/log-spy';

let logged: ReturnType<typeof spyOnLog>;
beforeEach(() => { logged = spyOnLog(); });
afterEach(() => vi.restoreAllMocks());

function machine(machineId: string) {
  return { machineId, start: vi.fn(async () => undefined), stop: vi.fn(async () => undefined) };
}

describe('PowerSwitch', () => {
  it('follows every machine of its site on one topic', async () => {
    const link = { connected: true, connect: vi.fn(async () => undefined), subscribe: vi.fn(async () => undefined), publish: vi.fn(), disconnect: vi.fn() };
    await new PowerSwitch('site-1', []).start(link as never);
    expect(link.connect).toHaveBeenCalledWith(expect.objectContaining({ clientId: 'site-1-floor-power' }));
    expect(link.subscribe).toHaveBeenCalledWith('sim/v1/site-1/power/+', expect.any(Function));
  });

  it('stops a machine on off and starts it again on on, once each', async () => {
    const printer = machine('p1s-04');
    const power = new PowerSwitch('site-1', [printer, machine('p1s-05')]);
    await power.receive(powerTopic('site-1', 'p1s-04'), POWER.OFF);
    await power.receive(powerTopic('site-1', 'p1s-04'), POWER.OFF);
    expect(printer.stop).toHaveBeenCalledTimes(1);
    await power.receive(powerTopic('site-1', 'p1s-04'), POWER.ON);
    await power.receive(powerTopic('site-1', 'p1s-04'), POWER.ON);
    expect(printer.start).toHaveBeenCalledTimes(1);
    expect(logged.contexts(LOG_EVENTS.MACHINE_POWERED_OFF)).toEqual([{ machineId: 'p1s-04' }]);
    expect(logged.contexts(LOG_EVENTS.MACHINE_POWERED_ON)).toEqual([{ machineId: 'p1s-04' }]);
  });

  it('ignores a machine it does not play and a word it does not know', async () => {
    const printer = machine('p1s-04');
    const power = new PowerSwitch('site-1', [printer]);
    await power.receive(powerTopic('site-1', 'p1s-09'), POWER.OFF);
    await power.receive(powerTopic('site-1', 'p1s-04'), 'reboot');
    expect(printer.stop).not.toHaveBeenCalled();
  });

  it('logs a start that fails and leaves the machine off, so the next on tries again', async () => {
    const printer = machine('p1s-04');
    printer.start.mockRejectedValueOnce(new Error('port in use'));
    const power = new PowerSwitch('site-1', [printer]);
    await power.receive(powerTopic('site-1', 'p1s-04'), POWER.OFF);
    await power.receive(powerTopic('site-1', 'p1s-04'), POWER.ON);
    expect(logged.contexts(LOG_EVENTS.MACHINE_POWER_FAILED)).toEqual([expect.objectContaining({ machineId: 'p1s-04', power: POWER.ON, error: 'port in use' })]);
    await power.receive(powerTopic('site-1', 'p1s-04'), POWER.OFF);
    expect(printer.stop).toHaveBeenCalledTimes(1);
    await power.receive(powerTopic('site-1', 'p1s-04'), POWER.ON);
    expect(printer.start).toHaveBeenCalledTimes(2);
  });
});
