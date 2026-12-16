import { beforeEach, describe, expect, it, vi } from 'vitest';

const knowledge = vi.hoisted(() => ({ storeEntry: vi.fn() }));
vi.mock('@hotmeshio/long-tail', () => ({ KnowledgeApi: knowledge }));

import { MANUAL_LOOKUP_DOMAIN, MANUAL_LOOKUPS } from '../../../src/floor/manual-lookups';
import { publishManualLookups } from '../../../src/services/manual-lookups';

describe('publishManualLookups', () => {
  beforeEach(() => { knowledge.storeEntry.mockReset(); });

  it("writes every manual line list and returns each one's current edition", async () => {
    knowledge.storeEntry.mockImplementation(async ({ key }: { key: string }) => ({ status: 200, data: { current_version: key.length } }));
    const pinned = await publishManualLookups();
    expect(Object.keys(pinned)).toEqual(MANUAL_LOOKUPS.map(({ key }) => key));
    expect(pinned['print-fails']).toBe('print-fails'.length);
    expect(knowledge.storeEntry).toHaveBeenCalledWith({ domain: MANUAL_LOOKUP_DOMAIN, key: 'checks-gluing', data: MANUAL_LOOKUPS[0].data, replace: true });
  });

  it('throws naming the list that could not be written', async () => {
    knowledge.storeEntry.mockResolvedValue({ status: 500, error: 'db down' });
    await expect(publishManualLookups()).rejects.toThrow('publish manual-line/checks-gluing: db down');
  });
});
