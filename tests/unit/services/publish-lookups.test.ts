import { beforeEach, describe, expect, it, vi } from 'vitest';

const knowledge = vi.hoisted(() => ({ storeEntry: vi.fn() }));
vi.mock('@hotmeshio/long-tail', () => ({ KnowledgeApi: knowledge }));

import { ROUTE, SITE_LOOKUPS, lookupId } from '../../../src/knowledge';
import { publishLookups } from '../../../src/services/publish-lookups';

describe('publishLookups', () => {
  beforeEach(() => { knowledge.storeEntry.mockReset(); });

  it("writes each lookup as code declares it and returns each one's current edition", async () => {
    knowledge.storeEntry.mockImplementation(async ({ key }: { key: string }) => ({ status: 200, data: { current_version: key.length } }));
    const editions = await publishLookups(SITE_LOOKUPS);
    expect(Object.keys(editions)).toEqual(SITE_LOOKUPS.map(lookupId));
    expect(editions[lookupId(ROUTE)]).toBe('route'.length);
    expect(knowledge.storeEntry).toHaveBeenCalledWith({ domain: ROUTE.domain, key: ROUTE.key, data: ROUTE.data, replace: true });
  });

  it('throws naming the lookup that could not be written', async () => {
    knowledge.storeEntry.mockResolvedValue({ status: 500, error: 'db down' });
    await expect(publishLookups([ROUTE])).rejects.toThrow('publish line/route: db down');
  });

  it('throws when the store returns no edition', async () => {
    knowledge.storeEntry.mockResolvedValue({ status: 200, data: {} });
    await expect(publishLookups([ROUTE])).rejects.toThrow('publish line/route: 200');
  });
});
