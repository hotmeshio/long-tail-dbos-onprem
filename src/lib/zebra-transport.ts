import { createConnection } from 'node:net';

import type { LTLabelTransport } from '@hotmeshio/long-tail';

import { LOG_EVENTS } from '../modules/constants';
import { log } from './logger';

const SEND_TIMEOUT_MS = 5_000;

/** Write raw ZPL to a label printer's print port: `host:port`, 9100 when no port is given. */
function sendRaw(destination: string, zpl: string): Promise<void> {
  const [host, port = '9100'] = destination.split(':');
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host, port: Number(port) });
    socket.setTimeout(SEND_TIMEOUT_MS, () => socket.destroy(new Error(`label printer ${destination} timed out`)));
    socket.once('error', reject);
    socket.once('connect', () => socket.end(zpl, () => resolve()));
  });
}

/**
 * A networked thermal label printer, such as a Zebra on the floor network. A
 * job names the printer as its destination; a job that names none is written
 * to the log, which is how the mock floor prints its bag labels.
 */
export function zebraTransport(): LTLabelTransport {
  return {
    formats: ['zpl'],
    async send({ jobId, payload, destination, labelCount }) {
      const zpl = typeof payload === 'string' ? payload : Buffer.from(payload).toString('utf8');
      if (destination) await sendRaw(destination, zpl);
      log(LOG_EVENTS.LABEL_SENT, { jobId, labelCount, printer: destination ?? 'log', ...(destination ? {} : { zpl }) });
      return { accepted: true, detail: destination ?? 'log' };
    },
  };
}
