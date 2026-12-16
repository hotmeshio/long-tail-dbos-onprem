import { createServer, type Server } from 'node:net';

import { afterEach, describe, expect, it } from 'vitest';

import { zebraTransport } from '../../../src/lib/zebra-transport';
import { LOG_EVENTS } from '../../../src/modules/constants';
import { spyOnLog } from '../../helpers/log-spy';

const ZPL = '^XA^FDS-1001^FS^XZ';
let server: Server | undefined;

/** A label printer's print port on localhost: what it received, once the sender closes. */
function labelPrinter(): Promise<{ port: number; received: Promise<string> }> {
  return new Promise((resolve) => {
    let deliver: (text: string) => void;
    const received = new Promise<string>((done) => { deliver = done; });
    server = createServer((socket) => {
      let text = '';
      socket.on('data', (chunk) => { text += chunk.toString(); });
      socket.on('end', () => deliver(text));
    });
    server.listen(0, '127.0.0.1', () => resolve({ port: (server!.address() as { port: number }).port, received }));
  });
}

afterEach(() => { server?.close(); server = undefined; });

describe('zebraTransport', () => {
  it('takes ZPL', () => {
    expect(zebraTransport().formats).toEqual(['zpl']);
  });

  it('writes the ZPL to the printer the job names, on its print port', async () => {
    const log = spyOnLog();
    const { port, received } = await labelPrinter();
    const receipt = await zebraTransport().send({ jobId: 'job-1', format: 'zpl', payload: ZPL, labelCount: 1, destination: `127.0.0.1:${port}` });
    expect(await received).toBe(ZPL);
    expect(receipt).toEqual({ accepted: true, detail: `127.0.0.1:${port}` });
    expect(log.contexts(LOG_EVENTS.LABEL_SENT)).toEqual([{ jobId: 'job-1', labelCount: 1, printer: `127.0.0.1:${port}` }]);
    log.spy.mockRestore();
  });

  it('writes the label to the log when the job names no printer, as the mock floor prints', async () => {
    const log = spyOnLog();
    expect(await zebraTransport().send({ jobId: 'job-2', format: 'zpl', payload: ZPL, labelCount: 1 })).toEqual({ accepted: true, detail: 'log' });
    expect(log.contexts(LOG_EVENTS.LABEL_SENT)).toEqual([{ jobId: 'job-2', labelCount: 1, printer: 'log', zpl: ZPL }]);
    log.spy.mockRestore();
  });

  it('throws when the printer cannot be reached, so the label is sent again', async () => {
    await expect(zebraTransport().send({ jobId: 'job-3', format: 'zpl', payload: ZPL, labelCount: 1, destination: '127.0.0.1:1' })).rejects.toThrow();
  });
});
