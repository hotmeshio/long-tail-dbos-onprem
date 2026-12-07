import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:tls';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { deleteFile, uploadFile } from '../../../src/lib/printer-ftps';
import { serveCard, type StoredFile } from '../../../mock/machines/printer-card';
import { ACCESS_CODE, testTls } from '../../helpers/printer-harness';

const card = new Map<string, StoredFile>();
let server: Server;
let port: number;
const local = join(mkdtempSync(join(tmpdir(), 'ftps-')), 'round-48.gcode.3mf');
const BYTES = 'frame file bytes '.repeat(500);

beforeAll(async () => {
  writeFileSync(local, BYTES);
  server = await serveCard(0, testTls(), ACCESS_CODE, card);
  port = (server.address() as AddressInfo).port;
});

afterAll(() => server.close());

const printer = (code = ACCESS_CODE) => ({ host: '127.0.0.1', port, code });

describe('printer FTPS', () => {
  it('uploads a file to the cache and names it as the print request will', async () => {
    expect(await uploadFile(printer(), local, 'A-1042-1.gcode.3mf')).toBe('file:///sdcard/cache/A-1042-1.gcode.3mf');
    expect(card.get('A-1042-1.gcode.3mf')).toMatchObject({ bytes: BYTES.length, sha256: createHash('sha256').update(BYTES).digest('hex') });
  });

  it('deletes a file, and counts one already gone as deleted', async () => {
    await uploadFile(printer(), local, 'A-1043-1.gcode.3mf');
    await deleteFile(printer(), 'A-1043-1.gcode.3mf');
    expect(card.has('A-1043-1.gcode.3mf')).toBe(false);
    await expect(deleteFile(printer(), 'A-1043-1.gcode.3mf')).resolves.toBeUndefined();
  });

  it('fails on the wrong access code', async () => {
    await expect(uploadFile(printer('wrong'), local, 'x.gcode.3mf')).rejects.toThrow('printer FTPS PASS: 530 Login incorrect');
  });
});
