import { beforeEach, describe, expect, it, vi } from 'vitest';

const knowledge = vi.hoisted(() => ({ getEntry: vi.fn() }));
vi.mock('@hotmeshio/long-tail', () => ({ KnowledgeApi: knowledge }));

import { readLineRoute } from '../../../../src/activities/order/route';
import { LINE_ROUTE, SITE_ROUTE } from '../../../../src/floor/line-route';

describe('readLineRoute', () => {
  beforeEach(() => { knowledge.getEntry.mockReset(); });

  it('reads the route as it stands, with the edition to pin', async () => {
    knowledge.getEntry.mockResolvedValue({ status: 200, data: { data: SITE_ROUTE, current_version: 2 } });
    expect(await readLineRoute()).toEqual({ ...SITE_ROUTE, version: 2 });
    expect(knowledge.getEntry).toHaveBeenCalledWith({ domain: LINE_ROUTE.domain, key: LINE_ROUTE.key });
  });

  it('throws when the site has no route', async () => {
    knowledge.getEntry.mockResolvedValue({ status: 200, data: null });
    await expect(readLineRoute()).rejects.toThrow('no line route in knowledge line/route');
  });

  it('throws when the route names no stations or the read fails', async () => {
    knowledge.getEntry.mockResolvedValue({ status: 200, data: { data: { ...SITE_ROUTE, stations: [] }, current_version: 1 } });
    await expect(readLineRoute()).rejects.toThrow('no line route');
    knowledge.getEntry.mockResolvedValue({ status: 500, error: 'db down' });
    await expect(readLineRoute()).rejects.toThrow('db down');
  });
});
