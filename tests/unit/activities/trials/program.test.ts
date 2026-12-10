import { describe, expect, it, vi } from 'vitest';

import { checkTrialFloor, clearProgram, configureTrials, publishProgram } from '../../../../src/activities/trials/program';
import { trialProgram } from '../../../helpers/trial-program';

describe('trial programs on the floor', () => {
  it('refuses a trial on a site that plays no floor', async () => {
    await expect(checkTrialFloor()).rejects.toThrow('trials run on the mock floor: set SITE_FLOOR and MACHINE_MQTT_URL');
    await expect(publishProgram(trialProgram())).rejects.toThrow('trials run on the mock floor');
  });

  it('retains the program for the mock machines, and clears it after', async () => {
    const publish = vi.fn(async () => undefined);
    configureTrials({ siteId: 'site-1', publish });
    expect(await checkTrialFloor()).toBe('site-1');
    const program = trialProgram();
    await publishProgram(program);
    await clearProgram('T-1');
    expect(publish.mock.calls).toEqual([
      ['sim/v1/site-1/trials/T-1', JSON.stringify(program), true],
      ['sim/v1/site-1/trials/T-1', '', true],
    ]);
  });
});
