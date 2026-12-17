import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';
import { checkServerIdentity } from 'node:tls';

import mqtt, { type IClientOptions } from 'mqtt';

import { PrinterBroker } from '../../../../mock/machines/printer-broker';
import { printerTls } from '../../../../mock/machines/printer-tls';

const CODE = 'mock-printer';
const SERIAL = 'PRN-001';
const tls = printerTls(SERIAL, mkdtempSync(join(tmpdir(), 'printer-broker-')));
const open: { end(force?: boolean): unknown }[] = [];
let broker: PrinterBroker | undefined;

afterEach(async () => {
  for (const c of open.splice(0)) c.end(true);
  await broker?.disconnect();
  broker = undefined;
});

async function started(): Promise<PrinterBroker> {
  broker = new PrinterBroker(0, CODE, tls);
  await broker.connect();
  return broker;
}

/** As the site's connector logs in: TLS, the CA's chain checked, the host name not. */
function client(port: number, password: string, options: IClientOptions = {}) {
  const c = mqtt.connect(`mqtts://127.0.0.1:${port}`, {
    username: 'bblp', password, protocolVersion: 4, reconnectPeriod: 0, connectTimeout: 2_000,
    ca: tls.ca, checkServerIdentity: () => undefined, ...options,
  } as IClientOptions);
  open.push(c);
  return c;
}

const connected = (c: ReturnType<typeof client>) => new Promise((resolve, reject) => { c.once('connect', resolve); c.once('error', reject); });

describe('a mock printer\'s own broker', () => {
  it('lets the site in over TLS as bblp with the access code, and carries reports out and requests in', async () => {
    const b = await started();
    const site = client(b.listeningPort, CODE);
    await connected(site);
    const requests: string[] = [];
    await b.subscribe(`device/${SERIAL}/request`, (msg) => requests.push(msg.payload));
    const report = new Promise<string>((resolve) => site.on('message', (_t, payload) => resolve(payload.toString())));
    await site.subscribeAsync(`device/${SERIAL}/report`);
    await b.publish(`device/${SERIAL}/report`, '{"print":{"gcode_state":"IDLE"}}', { qos: 0 });
    expect(await report).toBe('{"print":{"gcode_state":"IDLE"}}');
    await site.publishAsync(`device/${SERIAL}/request`, '{"pushing":{"command":"pushall"}}');
    await expect.poll(() => requests).toEqual(['{"pushing":{"command":"pushall"}}']);
  });

  it('refuses a wrong access code', async () => {
    const b = await started();
    const intruder = client(b.listeningPort, 'wrong');
    const err = await new Promise<Error>((resolve) => intruder.once('error', resolve));
    expect(err.message).toMatch(/Bad username or password|Not authorized/i);
  });

  it('serves a certificate issued to the serial, so a host name check fails as it does on a P1S', async () => {
    const b = await started();
    const strict = client(b.listeningPort, CODE, { checkServerIdentity } as IClientOptions);
    const err = await new Promise<Error>((resolve) => strict.once('error', resolve));
    expect(err.message).toMatch(/does not match certificate|altnames/i);
  });

  it('refuses a client without the CA that checks the chain', async () => {
    const b = await started();
    const unknown = client(b.listeningPort, CODE, { ca: undefined } as IClientOptions);
    const err = await new Promise<Error>((resolve) => unknown.once('error', resolve));
    expect(err.message).toMatch(/self.signed|unable to (get|verify)/i);
  });

  it('drops every client when it stops, as a printer powering off does', async () => {
    const b = await started();
    const site = client(b.listeningPort, CODE);
    await connected(site);
    const closed = new Promise<void>((resolve) => site.once('close', () => resolve()));
    await b.disconnect();
    await closed;
    expect(b.connected).toBe(false);
  });
});
