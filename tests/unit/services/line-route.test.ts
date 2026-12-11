import { beforeEach, describe, expect, it, vi } from 'vitest';

const knowledge = vi.hoisted(() => ({ storeEntry: vi.fn() }));
vi.mock('@hotmeshio/long-tail', () => ({ KnowledgeApi: knowledge }));

import { LINE_ROUTE, SITE_ROUTE } from '../../../src/floor/line-route';
import { publishLineRoute } from '../../../src/services/line-route';

describe('publishLineRoute', () => {
  beforeEach(() => { knowledge.storeEntry.mockReset(); });

  it('writes the whole route and returns the current edition', async () => {
    knowledge.storeEntry.mockResolvedValue({ status: 200, data: { current_version: 3 } });
    expect(await publishLineRoute(SITE_ROUTE)).toBe(3);
    expect(knowledge.storeEntry).toHaveBeenCalledWith({ domain: LINE_ROUTE.domain, key: LINE_ROUTE.key, data: SITE_ROUTE, replace: true });
  });

  it('throws when the write fails', async () => {
    knowledge.storeEntry.mockResolvedValue({ status: 500, error: 'db down' });
    await expect(publishLineRoute(SITE_ROUTE)).rejects.toThrow('publish line route: db down');
  });
});
