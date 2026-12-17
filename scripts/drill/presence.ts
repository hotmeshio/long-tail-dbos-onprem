import { Machines } from '@hotmeshio/long-tail';
import mqtt, { type MqttClient } from 'mqtt';

const { DEVICE_PRESENCE } = Machines;

interface Down { device: string; from: number; to?: number }

/**
 * Every printer's connector presence (`…/printer/<serial>/bridge`) as the site
 * broker carries it, with each stretch a printer read down. The watcher takes
 * the broker list, so it rides out a NATS node going away like any client.
 */
export class PresenceWatch {
  private readonly current = new Map<string, string>();
  private readonly downs: Down[] = [];
  private client?: MqttClient;

  async start(urls: string[], topicRoot: string, siteId: string, fleetId: string): Promise<void> {
    const servers = urls.map((u) => new URL(u)).map((u) => ({ host: u.hostname, port: Number(u.port) }));
    const client = mqtt.connect({ servers, clientId: `drill-presence-${process.pid}`, username: 'drill', password: 'dev_api_secret', protocolVersion: 4, clean: true, reconnectPeriod: 500 });
    client.on('error', () => undefined);
    client.on('message', (topic, payload) => this.take(topic.split('/').at(-2) ?? '', payload.toString()));
    await new Promise<void>((resolve, reject) => {
      client.once('connect', () => resolve());
      setTimeout(() => reject(new Error(`no site broker answered at ${urls.join(', ')}`)), 10_000);
    });
    await client.subscribeAsync(`${topicRoot}/${siteId}/${fleetId}/+/bridge`, { qos: 1 });
    this.client = client;
  }

  private take(device: string, value: string): void {
    const was = this.current.get(device);
    this.current.set(device, value);
    if (value === was) return;
    const now = Date.now();
    if (value === DEVICE_PRESENCE.DOWN) this.downs.push({ device, from: now });
    else {
      const open = this.downs.find((d) => d.device === device && d.to === undefined);
      if (open) open.to = now;
    }
  }

  /** Every printer it has heard of reads up. */
  allUp(devices: string[]): boolean {
    return devices.every((d) => this.current.get(d) === DEVICE_PRESENCE.UP);
  }

  isUp(device: string): boolean {
    return this.current.get(device) === DEVICE_PRESENCE.UP;
  }

  /** The longest a printer other than `except` read down since a moment, in ms, and which. */
  longestDown(since: number, except: string[] = []): { device: string; ms: number } | null {
    let worst: { device: string; ms: number } | null = null;
    for (const d of this.downs) {
      if (except.includes(d.device) || (d.to ?? Date.now()) < since) continue;
      const ms = (d.to ?? Date.now()) - Math.max(d.from, since);
      if (!worst || ms > worst.ms) worst = { device: d.device, ms };
    }
    return worst;
  }

  /** When a printer first read down, then up again, after a moment. */
  stretchOf(device: string, since: number): Down | undefined {
    return this.downs.find((d) => d.device === device && d.from >= since);
  }

  /** The watcher's session also carries the drill's own messages, such as a power switch. */
  async publish(topic: string, payload: string): Promise<void> {
    if (!this.client) throw new Error('the presence watch has not started');
    await this.client.publishAsync(topic, payload, { qos: 1 });
  }

  async stop(): Promise<void> {
    await this.client?.endAsync(true);
  }
}
