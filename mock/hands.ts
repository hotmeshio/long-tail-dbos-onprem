import { createServer, type Server } from 'node:http';

import { log } from '../src/lib/logger';
import { LOG_EVENTS } from '../src/modules/constants';
import type { Floor } from './floor';

/**
 * A person's hands on the mock floor. On a real line a person sets a plate on
 * the conveyor by hand; the mock takes the same act over HTTP, so a run that
 * plays a person can carry a plate it lifted off a printer to the line.
 *
 *   POST /conveyor  { "carrierId": "PL-1" }   the plate goes on upstream of the first station
 */
export function startHands(floor: Floor, port: number): Server {
  const server = createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/conveyor') {
      res.writeHead(404).end();
      return;
    }
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      let carrierId = '';
      try {
        carrierId = String(JSON.parse(raw || '{}').carrierId ?? '');
      } catch { /* answered below */ }
      if (!carrierId) {
        res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'carrierId is required' }));
        return;
      }
      floor.enter(carrierId);
      res.writeHead(202, { 'content-type': 'application/json' }).end(JSON.stringify({ carrierId }));
    });
  });
  server.listen(port, () => log(LOG_EVENTS.HANDS_LISTENING, { port }));
  return server;
}
