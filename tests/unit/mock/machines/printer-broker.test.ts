import { afterEach, describe, expect, it } from 'vitest';
import mqtt from 'mqtt';

import { PrinterBroker } from '../../../../mock/machines/printer-broker';

const CODE = 'mock-printer';
const open: { end(force?: boolean): unknown }[] = [];
let broker: PrinterBroker | undefined;

afterEach(async () => {
  for (const c of open.splice(0)) c.end(true);
  await broker?.disconnect();
  broker = undefined;
});

async function started(): Promise<PrinterBroker> {
  broker = new PrinterBroker(0, CODE);
  await broker.connect();
  return broker;
}

function client(port: number, password: string) {
  const c = mqtt.connect(`mqtt://127.0.0.1:${port}`, { username: 'bblp', password, protocolVersion: 4, reconnectPeriod: 0, connectTimeout: 2_000 });
  open.push(c);
  return c;
}

describe('a mock printer\'s own broker', () => {
  it('lets the site in as bblp with the access code, and carries reports out and requests in', async () => {
    const b = await started();
    const site = client(b.listeningPort, CODE);
    await new Promise((resolve, reject) => { site.once('connect', resolve); site.once('error', reject); });
    const requests: string[] = [];
    await b.subscribe('device/PRN-001/request', (msg) => requests.push(msg.payload));
    const report = new Promise<string>((resolve) => site.on('message', (_t, payload) => resolve(payload.toString())));
    await site.subscribeAsync('device/PRN-001/report');
    await b.publish('device/PRN-001/report', '{"print":{"gcode_state":"IDLE"}}', { qos: 0 });
    expect(await report).toBe('{"print":{"gcode_state":"IDLE"}}');
    await site.publishAsync('device/PRN-001/request', '{"pushing":{"command":"pushall"}}');
    await expect.poll(() => requests).toEqual(['{"pushing":{"command":"pushall"}}']);
  });

  it('refuses a wrong access code', async () => {
    const b = await started();
    const intruder = client(b.listeningPort, 'wrong');
    const err = await new Promise<Error>((resolve) => intruder.once('error', resolve));
    expect(err.message).toMatch(/Bad username or password|Not authorized/i);
  });

  it('drops every client when it stops, as a printer powering off does', async () => {
    const b = await started();
    const site = client(b.listeningPort, CODE);
    await new Promise((resolve) => site.once('connect', resolve));
    const closed = new Promise<void>((resolve) => site.once('close', () => resolve()));
    await b.disconnect();
    await closed;
    expect(b.connected).toBe(false);
  });
});
