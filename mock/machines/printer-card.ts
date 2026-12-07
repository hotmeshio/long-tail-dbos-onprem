/**
 * A mock printer's SD card, served as a P1S serves it: implicit FTPS, user
 * bblp with the access code, passive mode with the data channel over TLS.
 * Ported from long-tail-mqtt-printer (src/sim/ftps.ts). It keeps what each
 * STOR delivered (name, size, sha256) and forgets a file on DELE.
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type Server, type TLSSocket } from 'node:tls';

import { PRINTER_LOGIN } from '../../src/floor/printer-access';

export interface StoredFile { name: string; bytes: number; sha256: string; at: string }
export interface CardTls { key: Buffer; cert: Buffer }

/** A self-signed certificate for the mock printers, made once per host with openssl. */
export function cardTls(dir = join(tmpdir(), 'mock-printer-tls')): CardTls {
  mkdirSync(dir, { recursive: true });
  const key = join(dir, 'printer.key');
  const cert = join(dir, 'printer.pem');
  if (!existsSync(cert)) {
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '825', '-subj', '/CN=mock-printer', '-keyout', key, '-out', cert],
      { stdio: ['ignore', 'ignore', 'pipe'] });
  }
  return { key: readFileSync(key), cert: readFileSync(cert) };
}

/** One control session: log in, then PASV and STOR pairs, and DELE. */
class Session {
  private user = '';
  private loggedIn = false;
  private data?: Promise<TLSSocket>;
  private buffer = '';

  constructor(private readonly socket: TLSSocket, private readonly tls: CardTls, private readonly code: string, private readonly card: Map<string, StoredFile>) {
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => this.read(chunk));
    socket.on('error', () => socket.destroy());
    this.say(220, 'Mock printer FTPS ready');
  }

  private say(code: number, text: string): void {
    this.socket.write(`${code} ${text}\r\n`);
  }

  private read(chunk: string): void {
    this.buffer += chunk;
    for (let at = this.buffer.indexOf('\n'); at >= 0; at = this.buffer.indexOf('\n')) {
      const line = this.buffer.slice(0, at).replace(/\r$/, '');
      this.buffer = this.buffer.slice(at + 1);
      this.command(line).catch((err) => this.say(451, err.message));
    }
  }

  private async command(line: string): Promise<void> {
    const [verb, ...rest] = line.split(' ');
    const arg = rest.join(' ');
    switch (verb.toUpperCase()) {
      case 'USER':
        this.user = arg;
        return this.say(331, 'Password required');
      case 'PASS':
        this.loggedIn = this.user === PRINTER_LOGIN.USER && arg === this.code;
        return this.loggedIn ? this.say(230, 'Logged in') : this.say(530, 'Login incorrect');
      case 'QUIT':
        this.say(221, 'Bye');
        return void this.socket.end();
    }
    if (!this.loggedIn) return this.say(530, 'Not logged in');
    switch (verb.toUpperCase()) {
      case 'TYPE':
      case 'PBSZ':
      case 'PROT':
        return this.say(200, `${verb} ok`);
      case 'PWD':
        return this.say(257, '"/"');
      case 'PASV':
        return this.say(227, `Entering Passive Mode (${await this.passive()})`);
      case 'STOR':
        return this.store(arg);
      case 'DELE':
        return this.remove(arg);
      default:
        return this.say(502, `${verb} not implemented`);
    }
  }

  /** A data listener for one transfer, as `h1,h2,h3,h4,p1,p2`. */
  private passive(): Promise<string> {
    const server = createServer(this.tls);
    this.data = new Promise((resolve) => server.once('secureConnection', (socket) => {
      server.close();
      resolve(socket);
    }));
    return new Promise((resolve) => server.listen(0, () => {
      const { port } = server.address() as AddressInfo;
      const host = (this.socket.localAddress ?? '127.0.0.1').replace(/^::ffff:/, '').split('.');
      resolve([...(host.length === 4 ? host : ['127', '0', '0', '1']), Math.floor(port / 256), port % 256].join(','));
    }));
  }

  private remove(path: string): void {
    const name = path.split('/').pop()!;
    if (!this.card.delete(name)) return this.say(550, `${name}: no such file`);
    this.say(250, `${name} deleted`);
  }

  private async store(path: string): Promise<void> {
    if (!this.data) return this.say(425, 'Use PASV first');
    const socket = await this.data;
    this.data = undefined;
    this.say(150, `Opening data connection for ${path}`);
    const hash = createHash('sha256');
    let bytes = 0;
    socket.on('data', (chunk: Buffer) => {
      hash.update(chunk);
      bytes += chunk.length;
    });
    socket.on('end', () => {
      const name = path.split('/').pop()!;
      this.card.set(name, { name, bytes, sha256: hash.digest('hex'), at: new Date().toISOString() });
      this.say(226, 'Transfer complete');
    });
  }
}

/** Serve a printer's card on `port`; the card fills as files arrive. */
export function serveCard(port: number, tls: CardTls, code: string, card: Map<string, StoredFile>): Promise<Server> {
  const server = createServer(tls, (socket) => new Session(socket, tls, code, card));
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, () => resolve(server));
  });
}
