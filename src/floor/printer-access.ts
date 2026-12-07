/**
 * How the site reaches each printer's own storage: a Bambu printer serves its
 * SD card over implicit FTPS, user bblp, its access code as the password.
 * Each setting is a list of `machine:value` pairs, with `*` for every printer
 * not named:
 *
 *   BAMBU_HOSTS=*:192.168.1.40,p1s-02:192.168.1.41
 *   BAMBU_FTPS_PORTS=p1s-01:9901         990 when unset
 *   BAMBU_ACCESS_CODES=*:<code>
 */

export const PRINTER_LOGIN = { USER: 'bblp', FTPS_PORT: 990, CACHE_DIR: 'cache', CACHE_URL: 'file:///sdcard/cache' } as const;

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

/** The port and access code a printer's storage takes; throws when the site has no code for it. */
export function printerLogin(machineId: string, env: Env = process.env): Omit<PrinterAccess, 'host'> {
  const code = pick(parseMachineMap('BAMBU_ACCESS_CODES', env.BAMBU_ACCESS_CODES), machineId);
  if (!code) throw new Error(`BAMBU_ACCESS_CODES names no access code for printer ${machineId}`);
  const rawPort = pick(parseMachineMap('BAMBU_FTPS_PORTS', env.BAMBU_FTPS_PORTS), machineId);
  const port = rawPort ? Number(rawPort) : PRINTER_LOGIN.FTPS_PORT;
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error(`BAMBU_FTPS_PORTS has no valid port for printer ${machineId}: "${rawPort}"`);
  return { port, code };
}

/** The printer's storage address and login; throws when the site has no host or code for it. */
export function printerAccess(machineId: string, env: Env = process.env): PrinterAccess {
  const host = pick(parseMachineMap('BAMBU_HOSTS', env.BAMBU_HOSTS), machineId);
  if (!host) throw new Error(`BAMBU_HOSTS names no host for printer ${machineId}`);
  return { host, ...printerLogin(machineId, env) };
}

/** The URL a print request names for a file in the printer's cache. */
export const cachedFileUrl = (name: string) => `${PRINTER_LOGIN.CACHE_URL}/${name}`;
