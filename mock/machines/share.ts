import { execFile } from 'node:child_process';

import { parseMachineMap } from '../../src/floor/printer-access';

/**
 * How a mock station reads a job's files: over SMB from the site's share, as
 * the line's machines do. `SHARE_HOSTS` maps the host a UNC path names to the
 * address the mock reaches it at (`*` for any); the login is the share's.
 *
 *   SHARE_HOSTS=*:samba   SHARE_USER=line   SHARE_PASSWORD=<password>
 */

export interface ShareLogin {
  hosts: Record<string, string>;
  user: string;
  password: string;
}

export type ReadFile = (filePath: string) => Promise<Buffer>;

type Run = (file: string, args: string[], env: NodeJS.ProcessEnv) => Promise<Buffer>;

const ANY = '*';
const MAX_FILE_BYTES = 64 * 1024 * 1024;

export function shareLogin(env: NodeJS.ProcessEnv = process.env): ShareLogin {
  const user = env.SHARE_USER;
  const password = env.SHARE_PASSWORD;
  if (!user || !password) throw new Error('SHARE_USER and SHARE_PASSWORD are required to read job files');
  return { hosts: parseMachineMap('SHARE_HOSTS', env.SHARE_HOSTS), user, password };
}

/** `\\host\share\dir\file` as its host, share and path in the share. */
export function parseUnc(filePath: string): { host: string; share: string; path: string } {
  const parts = filePath.replace(/^\\\\/, '').split('\\');
  if (!filePath.startsWith('\\\\') || parts.length < 3 || parts.some((part) => !part)) throw new Error(`not a UNC file path: "${filePath}"`);
  const [host, share, ...rest] = parts;
  return { host, share, path: rest.join('/') };
}

const smbclient: Run = (file, args, env) => new Promise((resolve, reject) => {
  execFile(file, args, { env, encoding: 'buffer', maxBuffer: MAX_FILE_BYTES }, (err, stdout, stderr) => {
    if (err) reject(new Error(`smbclient: ${stderr.toString().trim() || err.message}`, { cause: err }));
    else resolve(stdout);
  });
});

/** Reads a file by its UNC path with smbclient; the password goes by environment, never on the command line. */
export function smbReader(login: ShareLogin, run: Run = smbclient): ReadFile {
  return (filePath) => {
    const { host, share, path } = parseUnc(filePath);
    const address = login.hosts[host] ?? login.hosts[ANY] ?? host;
    const env = { ...process.env, PASSWD: login.password };
    return run('smbclient', [`//${address}/${share}`, '-U', login.user, '-c', `get "${path}" -`], env);
  };
}
