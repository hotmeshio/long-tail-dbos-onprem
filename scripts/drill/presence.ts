import { Machines } from '@hotmeshio/long-tail';
import mqtt, { type MqttClient } from 'mqtt';

const { DEVICE_PRESENCE } = Machines;

const SUBSCRIBE_RETRY_MS = 1_000;
const SUBSCRIBE_WITHIN_MS = 30_000;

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
    const client = mqtt.connect({ servers, clientId: `drill-presence-${process.pid}`, username: 'drill', password: 'dev_api_secret', protocolVersion: 4, clean: true, reconnectPeriod: 500, resubscribe: false });
    const topic = `${topicRoot}/${siteId}/${fleetId}/+/bridge`;
    client.on('error', () => undefined);
    client.on('message', (t, payload) => this.take(t.split('/').at(-2) ?? '', payload.toString()));
    // A broker that just lost a peer can refuse a subscribe, so each connection subscribes until one is granted
    client.on('connect', () => void this.listen(client, topic));
    this.client = client;
    await this.until(() => this.listening, `no site broker granted ${topic} at ${urls.join(', ')}`);
  }

  private listening = false;
  private stopped = false;

  private async listen(client: MqttClient, topic: string): Promise<void> {
    this.listening = false;
    while (!this.stopped && client.connected) {
      const granted = await client.subscribeAsync(topic, { qos: 1 }).catch(() => []);
      if (granted.length > 0 && granted.every((g) => g.qos <= 1)) {
        this.listening = true;
        return;
      }
      await new Promise((r) => setTimeout(r, SUBSCRIBE_RETRY_MS));
    }
  }

  private async until(done: () => boolean, message: string): Promise<void> {
    const deadline = Date.now() + SUBSCRIBE_WITHIN_MS;
    while (!done()) {
      if (Date.now() > deadline) throw new Error(message);
      await new Promise((r) => setTimeout(r, 100));
    }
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
    this.stopped = true;
    await this.client?.endAsync(true);
  }
}
