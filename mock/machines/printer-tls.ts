/**
 * A mock printer's TLS identity, made as Bambu makes a P1S's: a certificate
 * issued to the printer's serial and signed by a CA, served with the CA so a
 * client can check the chain. The broker (8883) and the SD card (990) share it.
 * A client that holds the CA checks the chain but not the host name, since the
 * certificate names the serial, not the address. After long-tail-mqtt-printer
 * (src/sim/broker.ts).
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export interface PrinterTls {
  key: Buffer;
  /** The printer's certificate, then the CA's. */
  cert: Buffer;
  /** The CA alone, for a client that checks the chain. */
  ca: Buffer;
}

export const MOCK_CA_NAME = 'mock-printer-ca';
const DAYS = '825';

function openssl(dir: string, ...args: string[]): void {
  execFileSync('openssl', args, { cwd: dir, stdio: ['ignore', 'ignore', 'pipe'] });
}

/** The CA and the printer's certificate under `dir`, made once and reused. */
export function printerTls(serial: string, dir = join(tmpdir(), 'mock-printer-tls')): PrinterTls {
  if (!/^[\w.-]+$/.test(serial)) throw new Error(`a printer serial reads like 01P00A000000001, got "${serial}"`);
  mkdirSync(dir, { recursive: true });

  // 1. One CA for every mock printer
  if (!existsSync(join(dir, 'ca.pem'))) {
    openssl(dir, 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', DAYS, '-subj', `/CN=${MOCK_CA_NAME}`, '-keyout', 'ca.key', '-out', 'ca.pem');
  }

  // 2. The printer's certificate, issued to its serial
  const key = `${serial}.key`;
  const leaf = `${serial}.pem`;
  if (!existsSync(join(dir, leaf))) {
    writeFileSync(join(dir, 'printer.ext'), 'extendedKeyUsage=serverAuth\n');
    openssl(dir, 'req', '-newkey', 'rsa:2048', '-nodes', '-subj', `/CN=${serial}`, '-keyout', key, '-out', `${serial}.csr`);
    openssl(dir, 'x509', '-req', '-in', `${serial}.csr`, '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-days', DAYS, '-extfile', 'printer.ext', '-out', leaf);
  }

  // 3. Served as a chain
  const ca = readFileSync(join(dir, 'ca.pem'));
  return { key: readFileSync(join(dir, key)), cert: Buffer.concat([readFileSync(join(dir, leaf)), ca]), ca };
}
