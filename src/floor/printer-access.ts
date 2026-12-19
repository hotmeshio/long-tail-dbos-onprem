/**
 * How the site reaches each printer: a Bambu printer hosts its own MQTT broker
 * and serves its SD card over implicit FTPS, both as user bblp with its access
 * code as the password. Each per-printer setting is a list of `machine:value`
 * pairs, with `*` for every printer not named:
 *
 *   BAMBU_HOSTS=*:192.168.1.40,p1s-02:192.168.1.41
 *   BAMBU_FTPS_PORTS=p1s-01:9901         990 when unset
 *   BAMBU_MQTT_PORTS=p1s-01:8801         8883 when unset
 *   BAMBU_ACCESS_CODES=*:<code>
 *
 * A port or code ending in `+` is a base: each printer adds its number, so
 * `*:8800+` gives p1s-07 port 8807. A printer named by its cubby
 * (`acme-0-L-1-3`) is numbered by its rack position. The mock floor and a
 * simulator use it, since their printers share one host.
 *
 * BAMBU_FTPS=off copies no files: each print names a file already in the
 * printer's cache, as a simulator that serves no FTPS expects.
 *
 * The printer's broker speaks TLS. Its certificate is issued to its serial by
 * Bambu's CA: with BAMBU_CA_FILE the site checks it against that CA, otherwise
 * it accepts the printer's certificate, as it does for FTPS.
 */

import type { Machines } from '@hotmeshio/long-tail';

import { positionOf } from './printer-identity';
import { readCubby } from './sim-floor';

export const PRINTER_LOGIN = { USER: 'bblp', FTPS_PORT: 990, MQTT_PORT: 8883, CACHE_DIR: 'cache', CACHE_URL: 'file:///sdcard/cache' } as const;

/** MQTT 3.1.1, which a Bambu printer's broker speaks. */
const PRINTER_MQTT_PROTOCOL = 4;

const ANY = '*';

export interface PrinterAccess {
  host: string;
  port: number;
  code: string;
}

type Env = Record<string, string | undefined>;

/** `a:1,b:2` as a map; a malformed pair throws, naming the setting. */
export function parseMachineMap(name: string, raw: string | undefined): Record<string, string> {
  const map: Record<string, string> = {};
  for (const pair of (raw ?? '').split(',').map((each) => each.trim()).filter(Boolean)) {
    const at = pair.indexOf(':');
    if (at <= 0 || at === pair.length - 1) throw new Error(`${name} entries read machine:value, got "${pair}"`);
    map[pair.slice(0, at)] = pair.slice(at + 1);
  }
  return map;
}

const pick = (map: Record<string, string>, machineId: string) => map[machineId] ?? map[ANY];

/** A printer's number: its rack position when named by its cubby, else the number its id ends with (7 for p1s-07). */
function numberOf(machineId: string): number {
  const cubby = readCubby(machineId)?.cubby;
  return cubby ? positionOf(cubby) : Number(/(\d+)$/.exec(machineId)?.[1] ?? NaN);
}

/** A value as set, or a base ending in `+` plus the printer's number; undefined when either is not a number. */
function valueOf(raw: string, machineId: string): string | undefined {
  if (!raw.endsWith('+')) return raw;
  const value = Number(raw.slice(0, -1)) + numberOf(machineId);
  return Number.isInteger(value) ? String(value) : undefined;
}

/** A per-printer port from `name`, or `fallback` when the setting names none. */
function portOf(name: string, env: Env, machineId: string, fallback: number): number {
  const raw = pick(parseMachineMap(name, env[name]), machineId);
  const port = !raw ? fallback : Number(valueOf(raw, machineId));
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error(`${name} has no valid port for printer ${machineId}: "${raw}"`);
  return port;
}

/** The port and access code a printer's storage takes; throws when the site has no code for it. */
export function printerLogin(machineId: string, env: Env = process.env): Omit<PrinterAccess, 'host'> {
  const raw = pick(parseMachineMap('BAMBU_ACCESS_CODES', env.BAMBU_ACCESS_CODES), machineId);
  const code = raw && valueOf(raw, machineId);
  if (!code) throw new Error(`BAMBU_ACCESS_CODES names no access code for printer ${machineId}`);
  return { port: portOf('BAMBU_FTPS_PORTS', env, machineId, PRINTER_LOGIN.FTPS_PORT), code };
}

/** The printer's storage address and login; throws when the site has no host or code for it. */
export function printerAccess(machineId: string, env: Env = process.env): PrinterAccess {
  const host = pick(parseMachineMap('BAMBU_HOSTS', env.BAMBU_HOSTS), machineId);
  if (!host) throw new Error(`BAMBU_HOSTS names no host for printer ${machineId}`);
  return { host, ...printerLogin(machineId, env) };
}

/** Whether the site copies print files to its printers over FTPS (BAMBU_FTPS, on unless `off`). */
export function printerFtps(env: Env = process.env): boolean {
  const raw = env.BAMBU_FTPS || 'on';
  if (raw !== 'on' && raw !== 'off') throw new Error(`BAMBU_FTPS must be on or off, got "${raw}"`);
  return raw === 'on';
}

/** The URL a print request names for a file in the printer's cache. */
export const cachedFileUrl = (name: string) => `${PRINTER_LOGIN.CACHE_URL}/${name}`;

/** The port a printer's own MQTT broker listens on. */
export function printerMqttPort(machineId: string, env: Env = process.env): number {
  return portOf('BAMBU_MQTT_PORTS', env, machineId, PRINTER_LOGIN.MQTT_PORT);
}

/** The printer's own MQTT broker, as the site's connector logs in to it; throws when the site has no host or code for it. */
export function printerBroker(machineId: string, env: Env = process.env): Machines.MqttEndpoint {
  const { host, code } = printerAccess(machineId, env);
  const caFile = env.BAMBU_CA_FILE || undefined;
  return {
    url: `mqtts://${host}:${printerMqttPort(machineId, env)}`,
    protocolVersion: PRINTER_MQTT_PROTOCOL,
    username: PRINTER_LOGIN.USER,
    password: code,
    // The certificate names the serial, not the address, so the CA check is by chain alone
    ...(caFile ? { verifyServer: 'chain' as const, caFile } : { verifyServer: 'none' as const }),
  };
}
