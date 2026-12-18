import { describe, expect, it } from 'vitest';

import { loadConfig } from '../../../src/modules/config';

const KEYED = { CLOUD_URL: 'http://cloud.invalid', CLOUD_API_KEY: 'lt_bot_test', CLOUD_BOT_ID: 'bot-test' };
const load = (env: NodeJS.ProcessEnv = {}) => loadConfig({ ...KEYED, ...env });

describe('SITE_FLOOR', () => {
  it('is unset by default', () => {
    expect(load().floor).toBeUndefined();
  });

  it('names the floor to provision at start', () => {
    expect(load({ SITE_FLOOR: 'tutorial', MACHINE_MQTT_URL: 'mqtt://broker:1883' }).floor).toBe('tutorial');
  });

  it('reads a file floor from SITE_FLOOR_FILE, which it needs', () => {
    expect(load({ SITE_FLOOR: 'file', SITE_FLOOR_FILE: '/floors/sim.json' })).toMatchObject({ floor: 'file', floorFile: '/floors/sim.json' });
    expect(() => load({ SITE_FLOOR: 'file' })).toThrow('SITE_FLOOR_FILE is required');
  });

  it('throws for a floor the site does not know', () => {
    expect(() => load({ SITE_FLOOR: 'attic' })).toThrow('SITE_FLOOR must be one of tutorial, file, got "attic"');
  });
});

describe('the conveyor', () => {
  const FLOOR = { SITE_FLOOR: 'tutorial', MACHINE_MQTT_URL: 'mqtt://broker:1883' };

  it('runs only with the mock floor', () => {
    expect(load().conveyor).toBeUndefined();
    expect(load({ ...FLOOR, SITE_FLOOR: 'file', SITE_FLOOR_FILE: '/floors/sim.json' }).conveyor).toBeUndefined();
    expect(load(FLOOR).conveyor).toEqual({ mqtt: { url: 'mqtt://broker:1883', protocolVersion: 4 }, minAgeSeconds: 30 });
  });

  it('takes how long a plate rides from CONVEYOR_MIN_AGE_SECONDS', () => {
    expect(load({ ...FLOOR, CONVEYOR_MIN_AGE_SECONDS: '5' }).conveyor?.minAgeSeconds).toBe(5);
    expect(load({ ...FLOOR, CONVEYOR_MIN_AGE_SECONDS: '0' }).conveyor?.minAgeSeconds).toBe(0);
  });

  it('throws for a negative age, or a floor with no broker to reach its stations', () => {
    expect(() => load({ ...FLOOR, CONVEYOR_MIN_AGE_SECONDS: '-1' })).toThrow('CONVEYOR_MIN_AGE_SECONDS must be 0 or more, got "-1"');
    expect(() => load({ SITE_FLOOR: 'tutorial' })).toThrow('MACHINE_MQTT_URL is required');
  });
});
