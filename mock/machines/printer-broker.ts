/**
 * A mock printer's own MQTT broker, as a Bambu P1S hosts one on the LAN: MQTT
 * 3.1.1 over TLS with the printer's certificate, where the site's connector
 * logs in as bblp with the access code, reads the printer's reports and sends
 * it requests. The printer itself publishes and subscribes in process, so it
 * is always "connected" to its own broker.
 */

import { createServer, type Server } from 'node:tls';

import type { Aedes } from 'aedes' with { 'resolution-mode': 'import' };

import { PRINTER_LOGIN } from '../../src/floor/printer-access';
import type { PrinterTls } from './printer-tls';

/** MQTT CONNACK: bad user name or password. */
const BAD_LOGIN = 4;

type Broker = Aedes;

/** How a mock printer reaches its own broker: in process, or in memory in tests. */
export interface PrinterLink {
  readonly connected: boolean;
  connect(): Promise<void>;
  publish(topic: string, payload: string, opts: { qos: 0 | 1; retain?: boolean }): Promise<void>;
  subscribe(filter: string, handler: (msg: { topic: string; payload: string }) => void): Promise<void>;
  disconnect(): Promise<void>;
}

export class PrinterBroker implements PrinterLink {
  private broker?: Broker;
  private server?: Server;

  constructor(private readonly port: number, private readonly code: string, private readonly tls: PrinterTls) {}

  get connected(): boolean {
    return !!this.server?.listening;
  }

  /** The port the broker listens on; the configured one until it has started. */
  get listeningPort(): number {
    const address = this.server?.address();
    return typeof address === 'object' && address ? address.port : this.port;
  }

  async connect(): Promise<void> {
    // aedes is an ES module.
    const { Aedes: Broker } = await import('aedes');
    const broker = await Broker.createBroker({
      authenticate: (_client, username, password, done) => {
        if (username === PRINTER_LOGIN.USER && password?.toString() === this.code) return done(null, true);
        done(Object.assign(new Error('bad user name or password'), { returnCode: BAD_LOGIN }), false);
      },
    });
    const server = createServer({ key: this.tls.key, cert: this.tls.cert }, broker.handle);
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.port, () => resolve());
    });
    this.broker = broker;
    this.server = server;
  }

  async publish(topic: string, payload: string, opts: { qos: 0 | 1; retain?: boolean }): Promise<void> {
    const broker = this.broker;
    if (!broker) throw new Error(`publish before connect: ${topic}`);
    await new Promise<void>((resolve, reject) => {
      broker.publish({ cmd: 'publish', topic, payload: Buffer.from(payload), qos: opts.qos, retain: opts.retain ?? false, dup: false }, (err) => (err ? reject(err) : resolve()));
    });
  }

  async subscribe(filter: string, handler: (msg: { topic: string; payload: string }) => void): Promise<void> {
    const broker = this.broker;
    if (!broker) throw new Error('subscribe before connect');
    await new Promise<void>((resolve) => {
      broker.subscribe(filter, (packet, done) => {
        handler({ topic: packet.topic, payload: packet.payload.toString() });
        done();
      }, resolve);
    });
  }

  /** Closes the broker: every client is dropped, as when the printer powers off. */
  async disconnect(): Promise<void> {
    const { broker, server } = this;
    this.broker = undefined;
    this.server = undefined;
    await new Promise<void>((resolve) => (broker ? broker.close(() => resolve()) : resolve()));
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  }
}
