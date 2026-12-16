import { beforeEach, describe, expect, it, vi } from 'vitest';

const knowledge = vi.hoisted(() => ({ getEntry: vi.fn() }));
vi.mock('@hotmeshio/long-tail', () => ({ KnowledgeApi: knowledge }));

import { pinLookups } from '../../../../src/activities/knowledge';

describe('pinLookups', () => {
  beforeEach(() => { knowledge.getEntry.mockReset(); });

  it('pins the edition in force now of each lookup, with its data', async () => {
    knowledge.getEntry.mockImplementation(async ({ key }: { key: string }) => ({ status: 200, data: { data: { items: [key] }, current_version: 3 } }));
    expect(await pinLookups(['line/route', 'manual-line/checks-gluing'])).toEqual({
      'line/route': { version: 3, data: { items: ['route'] } },
      'manual-line/checks-gluing': { version: 3, data: { items: ['checks-gluing'] } },
    });
    expect(knowledge.getEntry).toHaveBeenCalledWith({ domain: 'manual-line', key: 'checks-gluing' });
  });

  it('throws naming a lookup the knowledge base does not hold', async () => {
    knowledge.getEntry.mockResolvedValue({ status: 200, data: null });
    await expect(pinLookups(['line/route'])).rejects.toThrow('no lookup line/route in knowledge: missing');
  });

  it('throws with the error of a failed read', async () => {
    knowledge.getEntry.mockResolvedValue({ status: 500, error: 'db down' });
    await expect(pinLookups(['line/route'])).rejects.toThrow('no lookup line/route in knowledge: db down');
  });
});
