/**
 * A Bambu printer's SD card over implicit FTPS, ported from
 * long-tail-mqtt-printer (src/printer/files.ts). Two operations, each one
 * session:
 *
 *   uploadFile   USER, PASS, TYPE I, PBSZ 0, PROT P, PASV, STOR cache/<name>
 *   deleteFile   USER, PASS, DELE cache/<name>
 *
 * The data channel reuses the control channel's TLS session, which the
 * printer requires. Deleting a file already gone succeeds.
 */

import { readFile } from 'node:fs/promises';
import { connect, type TLSSocket } from 'node:tls';

import { PRINTER_LOGIN, cachedFileUrl, type PrinterAccess } from '../floor/printer-access';

/** The printer writes to its card slowly: a 2 MB file takes over a minute before it confirms. */
const TIMEOUT_MS = 300_000;

/** One FTP control session: send a command, read its final reply. */
class Control {
  private buffer = '';
  private waiting: ((line: string) => void)[] = [];

  constructor(readonly socket: TLSSocket) {
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      this.buffer += chunk;
      for (let at = this.buffer.indexOf('\n'); at >= 0; at = this.buffer.indexOf('\n')) {
        const line = this.buffer.slice(0, at).replace(/\r$/, '');
        this.buffer = this.buffer.slice(at + 1);
        // A final reply is a code alone or before a space; `123-` lines continue a multi-line reply.
        if (/^\d{3}( |$)/.test(line)) this.waiting.shift()?.(line);
      }
    });
  }

  reply(): Promise<string> {
    return new Promise((resolve) => this.waiting.push(resolve));
  }

  async send(command: string, expect: RegExp): Promise<string> {
    const answer = this.reply();
    this.socket.write(`${command}\r\n`);
    const line = await answer;
    if (!expect.test(line)) throw new Error(`printer FTPS ${command.split(' ')[0]}: ${line}`);
    return line;
  }
}

function tlsTo(host: string, port: number, session?: Buffer): Promise<TLSSocket> {
  return new Promise((resolve, reject) => {
    // A printer's certificate is issued to its serial by Bambu's own CA, not to its LAN address.
    const socket = connect({ host, port, rejectUnauthorized: false, ...(session ? { session } : {}) }, () => resolve(socket));
    socket.setTimeout(TIMEOUT_MS, () => socket.destroy(new Error(`printer FTPS at ${host}:${port} timed out`)));
    socket.on('error', reject);
  });
}

async function withSession<T>(printer: PrinterAccess, work: (control: Control) => Promise<T>): Promise<T> {
  const control = new Control(await tlsTo(printer.host, printer.port));
  try {
    await control.reply();
    await control.send(`USER ${PRINTER_LOGIN.USER}`, /^331\b/);
    await control.send(`PASS ${printer.code}`, /^230\b/);
    return await work(control);
  } finally {
    control.socket.end('QUIT\r\n');
  }
}

/** Upload `localPath` to the printer's cache as `name`; returns the URL a print request names. */
export function uploadFile(printer: PrinterAccess, localPath: string, name: string): Promise<string> {
  return withSession(printer, async (control) => {
    // 1. Binary, with the data channel protected
    await control.send('TYPE I', /^200\b/);
    await control.send('PBSZ 0', /^200\b/);
    await control.send('PROT P', /^200\b/);

    // 2. A passive data channel on the control channel's TLS session
    const pasv = await control.send('PASV', /^227\b/);
    const [p1, p2] = pasv.match(/\((\d+),(\d+),(\d+),(\d+),(\d+),(\d+)\)/)!.slice(5).map(Number);
    const stored = control.send(`STOR ${PRINTER_LOGIN.CACHE_DIR}/${name}`, /^1\d\d\b/);
    const data = await tlsTo(printer.host, p1 * 256 + p2, control.socket.getSession());
    await stored;

    // 3. Send the file, close the data channel, wait for the printer to confirm
    const done = control.reply();
    const bytes = await readFile(localPath);
    await new Promise<void>((resolve, reject) => data.end(bytes, () => resolve()).on('error', reject));
    const line = await done;
    if (!/^226\b/.test(line)) throw new Error(`printer FTPS STOR: ${line}`);
    return cachedFileUrl(name);
  });
}

/** Delete `name` from the printer's cache; a file already gone counts as deleted. */
export function deleteFile(printer: PrinterAccess, name: string): Promise<void> {
  return withSession(printer, async (control) => {
    await control.send(`DELE ${PRINTER_LOGIN.CACHE_DIR}/${name}`, /^(250|550)\b/);
  });
}
