import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);

/** The drill's compose files; COMPOSE_FILE overrides them, as docker compose reads it. */
export const COMPOSE_FILE = process.env.COMPOSE_FILE || 'docker-compose.yml:docker/drill/docker-compose.yml';

/** The site's three app nodes, each its own DBOS executor `<site>-<node>`. */
export const APP_NODES = { app: 'node-1', 'app-2': 'node-2', 'app-3': 'node-3' } as const;
export type AppNode = keyof typeof APP_NODES;
export const NATS_NODES = ['nats', 'nats-2', 'nats-3'] as const;
export const POSTGRES = 'postgres';

export async function docker(...args: string[]): Promise<string> {
  const { stdout } = await exec('docker', args, { maxBuffer: 64 * 1024 * 1024 });
  return stdout.trim();
}

export async function compose(...args: string[]): Promise<string> {
  const { stdout } = await exec('docker', ['compose', ...args], { env: { ...process.env, COMPOSE_FILE }, maxBuffer: 64 * 1024 * 1024 });
  return stdout.trim();
}

/** What the drill does to the site's containers, by compose service. */
export class Stack {
  private readonly ids = new Map<string, string>();
  private network?: string;

  async containerOf(service: string): Promise<string> {
    const known = this.ids.get(service);
    if (known) return known;
    const id = (await compose('ps', '-aq', service)).split('\n')[0];
    if (!id) throw new Error(`no container for ${service}; start the drill stack first (docs/drill.md)`);
    this.ids.set(service, id);
    return id;
  }

  /** The host address of a service's container port, e.g. `localhost:3720`. */
  async hostPort(service: string, port: number): Promise<string> {
    const bound = await compose('port', service, String(port));
    return bound.replace('0.0.0.0', 'localhost');
  }

  async running(service: string): Promise<boolean> {
    return (await docker('inspect', '-f', '{{.State.Running}}', await this.containerOf(service))) === 'true';
  }

  /** Each running app node's address on the site network, for matching Postgres sessions to nodes. */
  async nodeAddresses(): Promise<Map<string, AppNode>> {
    const byAddress = new Map<string, AppNode>();
    for (const node of Object.keys(APP_NODES) as AppNode[]) {
      const ip = await docker('inspect', '-f', '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}', await this.containerOf(node));
      for (const each of ip.split(' ').filter(Boolean)) byAddress.set(each, node);
    }
    return byAddress;
  }

  kill(service: string) { return this.containerOf(service).then((id) => docker('kill', '--signal', 'KILL', id)); }
  start(service: string) { return this.containerOf(service).then((id) => docker('start', id)); }
  /** A graceful stop: SIGTERM, then SIGKILL after the grace period. */
  stop(service: string) { return this.containerOf(service).then((id) => docker('stop', '-t', '20', id)); }
  restart(service: string) { return this.containerOf(service).then((id) => docker('restart', '-t', '20', id)); }
  pause(service: string) { return this.containerOf(service).then((id) => docker('pause', id)); }
  unpause(service: string) { return this.containerOf(service).then((id) => docker('unpause', id)); }

  /** Pull the service's network cable: nothing it sends arrives, and nothing tells its peers. */
  async disconnect(service: string): Promise<void> {
    const id = await this.containerOf(service);
    this.network ??= (await docker('inspect', '-f', '{{range $name, $_ := .NetworkSettings.Networks}}{{$name}} {{end}}', id)).split(' ')[0];
    await docker('network', 'disconnect', this.network, id);
  }

  async connect(service: string): Promise<void> {
    if (!this.network) throw new Error(`${service} was never disconnected`);
    const node = service in APP_NODES;
    // The node keeps answering as the asset VIP once it is back.
    await docker('network', 'connect', ...(node ? ['--alias', 'assets', '--alias', service] : ['--alias', service]), this.network, await this.containerOf(service));
  }

  /** The service's log lines since a moment, parsed where they are JSON. */
  async logs(service: string, since: Date): Promise<Record<string, unknown>[]> {
    const raw = await docker('logs', '--since', since.toISOString(), await this.containerOf(service)).catch(() => '');
    return raw.split('\n').flatMap((line) => {
      if (!line.startsWith('{')) return [];
      try { return [JSON.parse(line) as Record<string, unknown>]; } catch { return []; }
    });
  }
}
