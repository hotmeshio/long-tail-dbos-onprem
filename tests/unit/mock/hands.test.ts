import type { AddressInfo } from 'node:net';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Floor } from '../../../mock/floor';
import { startHands } from '../../../mock/hands';
import { PROCESS } from '../../../src/modules/constants';
import { spyOnLog } from '../../helpers/log-spy';

let server: ReturnType<typeof startHands>;
let arrivals: string[];

const post = (path: string, body: unknown) => {
  const { port } = server.address() as AddressInfo;
  return fetch(`http://127.0.0.1:${port}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
};

beforeEach(async () => {
  spyOnLog();
  arrivals = [];
  const floor = new Floor();
  floor.join(PROCESS.EDGING, (carrierId) => arrivals.push(carrierId));
  server = startHands(floor, 0);
  await new Promise((resolve) => server.once('listening', resolve));
});

afterEach(() => {
  server.close();
  vi.restoreAllMocks();
});

describe('startHands', () => {
  it('sets a plate on the conveyor upstream of the first station', async () => {
    const res = await post('/conveyor', { carrierId: 'PL-HAND01' });
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ carrierId: 'PL-HAND01' });
    expect(arrivals).toEqual(['PL-HAND01']);
  });

  it('asks for the carrier', async () => {
    expect((await post('/conveyor', {})).status).toBe(400);
    expect(arrivals).toEqual([]);
  });

  it('knows no other act', async () => {
    expect((await post('/elsewhere', { carrierId: 'PL-1' })).status).toBe(404);
  });
});
