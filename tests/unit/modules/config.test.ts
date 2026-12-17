import { describe, expect, it } from 'vitest';

import { CLOUD_ROLE, LINE_DEFAULT } from '../../../src/modules/constants';
import { dbosSystemDatabaseUrl, envInt, envRequired, envStr, loadConfig, loadMachineMqtt } from '../../../src/modules/config';

const KEYED = { CLOUD_URL: 'http://cloud.invalid', CLOUD_API_KEY: 'lt_bot_test', CLOUD_BOT_ID: 'bot-test' };
const load = (env: NodeJS.ProcessEnv = {}) => loadConfig({ ...KEYED, ...env });

describe('env readers', () => {
  it('envStr falls back for a missing or empty value', () => {
    expect(envStr({ NAME: 'set' }, 'NAME', 'fallback')).toBe('set');
    expect(envStr({}, 'NAME', 'fallback')).toBe('fallback');
    expect(envStr({ NAME: '' }, 'NAME', 'fallback')).toBe('fallback');
  });

  it('envInt reads an integer and falls back when unset', () => {
    expect(envInt({ PORT: '8080' }, 'PORT', 3000)).toBe(8080);
    expect(envInt({}, 'PORT', 3000)).toBe(3000);
  });

  it.each(['abc', '1.5', '10s'])('envInt throws for "%s", naming the variable', (raw) => {
    expect(() => envInt({ PORT: raw }, 'PORT', 3000)).toThrow(`PORT must be an integer, got "${raw}"`);
  });

  it('envRequired returns the value or throws naming the variable', () => {
    expect(envRequired({ CLOUD_URL: 'http://cloud.invalid' }, 'CLOUD_URL')).toBe('http://cloud.invalid');
    expect(() => envRequired({}, 'CLOUD_URL')).toThrow('CLOUD_URL is required');
    expect(() => envRequired({ CLOUD_URL: '' }, 'CLOUD_URL')).toThrow('CLOUD_URL is required');
  });
});

describe('loadConfig defaults', () => {
  const config = load();

  it('defaults the server, the database and DBOS', () => {
    expect(config.port).toBe(3000);
    expect(config.admin).toEqual({ user: 'superadmin', password: undefined, email: undefined });
    expect(config.jwtSecret).toBeUndefined();
    expect(config.database).toEqual({ connectionString: undefined, host: 'localhost', port: 5432, user: 'postgres', password: 'password', database: 'longtail' });
    expect(config.nats).toBeUndefined();
    expect(config.dbos).toEqual({ name: 'long-tail-dbos-onprem', executorId: 'site-1-node-1', appVersion: 'onprem-v1', systemDatabaseUrl: undefined });
  });

  it('defaults the cloud timeouts and retry policy', () => {
    expect(config.cloud).toEqual({
      url: 'http://cloud.invalid',
      credentials: { apiKey: 'lt_bot_test', botId: 'bot-test' },
      timeoutMs: 15_000,
      downloadTimeoutMs: 600_000,
      retry: { retries: 2, baseDelayMs: 500, maxDelayMs: 5_000 },
    });
  });

  it('defaults intake, assets, the print, the gantry, the lines and the report backoff', () => {
    expect(config.intake).toEqual({ role: CLOUD_ROLE.MANUFACTURING, claimMinutes: 10_080, batch: 5 });
    expect(config.assets).toEqual({ workDir: './work', port: 3001, baseUrl: 'http://localhost:3001' });
    expect(config.siteId).toBe('site-1');
    expect(config.nodeId).toBe('node-1');
    expect(config.print).toEqual({ model: 'P1S', filament: 'PLA', timeout: '4h' });
    expect(config.gantry).toEqual({ moveTimeout: '10m' });
    expect(config.lines).toEqual([LINE_DEFAULT]);
    expect(config.people).toEqual({ password: undefined });
    expect(config.report).toEqual({ baseSeconds: 5, capSeconds: 300 });
  });

  it('reads process.env when no env is given', () => {
    expect(loadConfig().cloud.url).toBe(process.env.CLOUD_URL);
  });
});

describe('the DBOS executor', () => {
  it('is the site and the node, so each node of a site recovers its own runs and no other\'s', () => {
    expect(load({ SITE_ID: 'site-2', NODE_ID: 'node-c' }).dbos.executorId).toBe('site-2-node-c');
  });

  it('takes DBOS__VMID when the deployment names it', () => {
    expect(load({ NODE_ID: 'node-c', DBOS__VMID: 'press-hall-a' }).dbos.executorId).toBe('press-hall-a');
  });
});

describe('loadConfig overrides', () => {
  it('reads every tunable from the environment', () => {
    const config = load({
      PORT: '8080', POSTGRES_HOST: 'db', POSTGRES_PORT: '5433', DBOS__VMID: 'site-2', CLOUD_TIMEOUT_MS: '2000', CLOUD_MAX_RETRIES: '0',
      INTAKE_ROLE: 'assembly', INTAKE_BATCH: '1', WORK_DIR: '/data/work', SITE_ID: 'site-2', NODE_ID: 'node-b',
      PRINT_MODEL: 'X1C', PRINT_FILAMENT: 'PETG', PRINT_TIMEOUT: '30m', GANTRY_TIMEOUT: '2m',
      LINES: 'line-01, line-02,', PEOPLE_PASSWORD: 'shown-to-nobody', REPORT_RETRY_BASE_SECONDS: '1', REPORT_RETRY_CAP_SECONDS: '8',
    });
    expect(config.port).toBe(8080);
    expect(config.database).toMatchObject({ host: 'db', port: 5433 });
    expect(config.dbos.executorId).toBe('site-2');
    expect(config.cloud).toMatchObject({ timeoutMs: 2000, retry: { retries: 0 } });
    expect(config.intake).toMatchObject({ role: 'assembly', batch: 1 });
    expect(config.assets.workDir).toBe('/data/work');
    expect(config.siteId).toBe('site-2');
    expect(config.nodeId).toBe('node-b');
    expect(config.print).toEqual({ model: 'X1C', filament: 'PETG', timeout: '30m' });
    expect(config.gantry).toEqual({ moveTimeout: '2m' });
    expect(config.lines).toEqual(['line-01', 'line-02']);
    expect(config.people.password).toBe('shown-to-nobody');
    expect(config.report).toEqual({ baseSeconds: 1, capSeconds: 8 });
  });

  it('strips trailing slashes from the cloud url and the asset base url', () => {
    const config = load({ CLOUD_URL: 'http://cloud.invalid//', ASSET_BASE_URL: 'http://site.invalid:9000/' });
    expect(config.cloud.url).toBe('http://cloud.invalid');
    expect(config.assets.baseUrl).toBe('http://site.invalid:9000');
  });

  it('derives the asset base url from the asset port', () => {
    expect(load({ ASSET_PORT: '4100' }).assets).toMatchObject({ port: 4100, baseUrl: 'http://localhost:4100' });
  });

  it('configures NATS only when a url is given', () => {
    expect(load({ NATS_URL: 'nats://nats:4222', NATS_TOKEN: 'secret' }).nats).toEqual({ url: 'nats://nats:4222', wsProxy: undefined, token: 'secret' });
    expect(load({ NATS_TOKEN: 'secret' }).nats).toBeUndefined();
  });
});

describe('loadConfig validation', () => {
  it('throws without CLOUD_URL', () => {
    expect(() => loadConfig({ CLOUD_API_KEY: 'lt_bot_test', CLOUD_BOT_ID: 'bot-test' })).toThrow('CLOUD_URL is required');
  });

  it('throws without the bot key or its bot id', () => {
    expect(() => loadConfig({ CLOUD_URL: 'http://cloud.invalid', CLOUD_BOT_ID: 'bot-test' })).toThrow('CLOUD_API_KEY is required');
    expect(() => loadConfig({ CLOUD_URL: 'http://cloud.invalid', CLOUD_API_KEY: 'lt_bot_test' })).toThrow('CLOUD_BOT_ID is required');
  });

  it.each([
    'ASSET_PORT', 'CLOUD_TIMEOUT_MS', 'CLOUD_DOWNLOAD_TIMEOUT_MS', 'CLOUD_RETRY_BASE_MS', 'CLOUD_RETRY_MAX_MS',
    'INTAKE_CLAIM_MINUTES', 'INTAKE_BATCH', 'REPORT_RETRY_BASE_SECONDS', 'REPORT_RETRY_CAP_SECONDS',
  ])('throws when %s is zero or negative', (name) => {
    expect(() => load({ [name]: '0' })).toThrow(`${name} must be greater than 0, got "0"`);
    expect(() => load({ [name]: '-3' })).toThrow(`${name} must be greater than 0`);
  });

  it('throws for a tunable that is not an integer', () => {
    expect(() => load({ INTAKE_BATCH: 'many' })).toThrow('INTAKE_BATCH must be an integer');
  });

  it('throws when the report cap is below its base', () => {
    expect(() => load({ REPORT_RETRY_BASE_SECONDS: '10', REPORT_RETRY_CAP_SECONDS: '5' })).toThrow('REPORT_RETRY_CAP_SECONDS (5) must be at least REPORT_RETRY_BASE_SECONDS (10)');
    expect(load({ REPORT_RETRY_BASE_SECONDS: '10', REPORT_RETRY_CAP_SECONDS: '10' }).report).toEqual({ baseSeconds: 10, capSeconds: 10 });
  });
});

describe('dbosSystemDatabaseUrl', () => {
  it('prefers the DBOS url, then the connection string', () => {
    expect(dbosSystemDatabaseUrl(load({ DBOS_SYSTEM_DATABASE_URL: 'postgresql://dbos/sys', DATABASE_URL: 'postgresql://app/db' }))).toBe('postgresql://dbos/sys');
    expect(dbosSystemDatabaseUrl(load({ DATABASE_URL: 'postgresql://app/db' }))).toBe('postgresql://app/db');
  });

  it('builds a url from the parts, encoding the user and the password', () => {
    const config = load({ POSTGRES_HOST: 'db', POSTGRES_PORT: '5433', POSTGRES_USER: 'site user', POSTGRES_PASSWORD: 'p@ss/word', POSTGRES_DB: 'site' });
    expect(dbosSystemDatabaseUrl(config)).toBe('postgresql://site%20user:p%40ss%2Fword@db:5433/site');
  });
});

describe('SITE_FLOOR', () => {
  it('is unset by default', () => {
    expect(load().floor).toBeUndefined();
  });

  it('names the floor to provision at start', () => {
    expect(load({ SITE_FLOOR: 'tutorial', MACHINE_MQTT_URL: 'mqtt://broker:1883' }).floor).toBe('tutorial');
  });

  it('throws for a floor the site does not know', () => {
    expect(() => load({ SITE_FLOOR: 'attic' })).toThrow('SITE_FLOOR must be one of tutorial, got "attic"');
  });
});

describe('loadMachineMqtt', () => {
  const URL = { MACHINE_MQTT_URL: 'mqtt://broker:1883' };

  it('speaks MQTT 3.1.1 unless told otherwise', () => {
    expect(loadMachineMqtt(URL)).toEqual({ url: 'mqtt://broker:1883', protocolVersion: 4 });
    expect(loadMachineMqtt({ ...URL, MACHINE_MQTT_PROTOCOL: '5' }).protocolVersion).toBe(5);
  });

  it('carries the login the gateways use', () => {
    const mqtt = loadMachineMqtt({ ...URL, MACHINE_MQTT_USERNAME: '{clientId}', MACHINE_MQTT_PASSWORD: 'token' });
    expect(mqtt).toMatchObject({ username: '{clientId}', password: 'token' });
  });

  it('carries the TLS files the gateways use, and a list of cluster nodes as given', () => {
    const mqtt = loadMachineMqtt({ MACHINE_MQTT_URL: 'mqtts://a:8883,mqtts://b:8883', MACHINE_MQTT_CA: '/certs/ca.pem', MACHINE_MQTT_CERT: '/certs/{clientId}.pem', MACHINE_MQTT_KEY: '/certs/{clientId}.key' });
    expect(mqtt).toMatchObject({ url: 'mqtts://a:8883,mqtts://b:8883', caFile: '/certs/ca.pem', certFile: '/certs/{clientId}.pem', keyFile: '/certs/{clientId}.key' });
  });

  it('throws for a protocol that is not 4 or 5, or no broker', () => {
    expect(() => loadMachineMqtt({ ...URL, MACHINE_MQTT_PROTOCOL: '3' })).toThrow('MACHINE_MQTT_PROTOCOL must be 4 or 5, got "3"');
    expect(() => loadMachineMqtt({})).toThrow('MACHINE_MQTT_URL is required');
  });
});

describe('the conveyor', () => {
  const FLOOR = { SITE_FLOOR: 'tutorial', MACHINE_MQTT_URL: 'mqtt://broker:1883' };

  it('runs only with the mock floor', () => {
    expect(load().conveyor).toBeUndefined();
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
