import { beforeEach, describe, expect, it, vi } from 'vitest';

const knowledge = vi.hoisted(() => ({ getEntry: vi.fn() }));
vi.mock('@hotmeshio/long-tail', () => ({ KnowledgeApi: knowledge }));

import { readManualLookups } from '../../../../src/activities/manual/lookups';
import { MANUAL_LOOKUPS } from '../../../../src/floor/manual-lookups';

describe('readManualLookups', () => {
  beforeEach(() => { knowledge.getEntry.mockReset(); });

  it('reads the edition of every list in force now, for a set to pin', async () => {
    knowledge.getEntry.mockResolvedValue({ status: 200, data: { current_version: 2, data: {} } });
    const pinned = await readManualLookups();
    expect(Object.values(pinned)).toEqual(MANUAL_LOOKUPS.map(() => 2));
    expect(knowledge.getEntry).toHaveBeenCalledWith({ domain: 'manual-line', key: 'print-fails' });
  });

  it('throws when a list was never written', async () => {
    knowledge.getEntry.mockResolvedValue({ status: 404, error: 'not found' });
    await expect(readManualLookups()).rejects.toThrow('no manual line list in knowledge manual-line/checks-gluing: not found');
  });
});
