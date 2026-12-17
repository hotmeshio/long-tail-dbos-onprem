import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { X509Certificate } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { MOCK_CA_NAME, printerTls } from '../../../../mock/machines/printer-tls';

const dir = mkdtempSync(join(tmpdir(), 'printer-tls-'));
const leafOf = (chain: Buffer) => new X509Certificate(chain.toString().split(/(?<=-----END CERTIFICATE-----)\n?/)[0]);

describe('printerTls', () => {
  it('issues the printer\'s certificate to its serial, signed by the mock CA', () => {
    const tls = printerTls('PRN-001', dir);
    const leaf = leafOf(tls.cert);
    const ca = new X509Certificate(tls.ca);
    expect(leaf.subject).toBe('CN=PRN-001');
    expect(leaf.issuer).toBe(`CN=${MOCK_CA_NAME}`);
    expect(leaf.verify(ca.publicKey)).toBe(true);
    expect(leaf.keyUsage).toContain('1.3.6.1.5.5.7.3.1');
  });

  it('serves the CA after the printer\'s certificate, as a chain', () => {
    const tls = printerTls('PRN-001', dir);
    expect(tls.cert.toString().endsWith(tls.ca.toString())).toBe(true);
    expect(tls.cert.toString().match(/BEGIN CERTIFICATE/g)).toHaveLength(2);
  });

  it('signs every printer with one CA, and reuses what it made', () => {
    const one = printerTls('PRN-001', dir);
    const two = printerTls('PRN-002', dir);
    expect(two.ca.equals(one.ca)).toBe(true);
    expect(leafOf(two.cert).subject).toBe('CN=PRN-002');
    expect(printerTls('PRN-001', dir).key.equals(one.key)).toBe(true);
  });

  it('refuses a serial that is not a plain name', () => {
    expect(() => printerTls('../etc', dir)).toThrow('a printer serial reads like');
  });
});
