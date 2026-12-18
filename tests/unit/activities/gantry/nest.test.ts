import { beforeEach, describe, expect, it, vi } from 'vitest';

const knowledge = vi.hoisted(() => ({ getEntry: vi.fn(), storeEntry: vi.fn(), setField: vi.fn(), removeField: vi.fn(), listEntries: vi.fn() }));
vi.mock('@hotmeshio/long-tail', () => ({ KnowledgeApi: knowledge }));

import { keepInNest, nestCarriers, nestOf, releaseFromNest, replaceNest, type NestEntry } from '../../../../src/activities/gantry/nest';
import { GANTRY_NESTS } from '../../../../src/modules/constants';

const entry = (n: number, at: string): NestEntry => ({
  carrierId: `PL-${n}`, actionId: `a-${n}`, processJobId: `job~U-${n}`, unitId: `U-${n}`, printer: `line-01-P0${n}`, unloadedAt: at,
});
const slotsOf = (...entries: NestEntry[]) => ({ slots: Object.fromEntries(entries.map(({ carrierId, ...slot }) => [carrierId, slot])) });

beforeEach(() => {
  for (const fn of Object.values(knowledge)) fn.mockReset();
  for (const fn of [knowledge.setField, knowledge.storeEntry, knowledge.removeField]) fn.mockResolvedValue({ status: 200 });
});

describe("the site's record of a gantry's nest", () => {
  it('keeps a plate under its carrier, one entry per gantry, with one field write', async () => {
    await keepInNest('gantry-01', entry(1, '2026-12-18T15:00:00.000Z'));
    const { carrierId: _carrier, ...slot } = entry(1, '2026-12-18T15:00:00.000Z');
    expect(knowledge.setField).toHaveBeenCalledWith({ domain: GANTRY_NESTS, key: 'gantry-01', path: 'slots.PL-1', value: slot });
  });

  it('lets a plate go, and says so only when the record held it', async () => {
    expect(await releaseFromNest('gantry-01', 'PL-1')).toEqual({ released: true });
    knowledge.removeField.mockResolvedValue({ status: 404 });
    expect(await releaseFromNest('gantry-01', 'PL-9')).toEqual({ released: false });
    knowledge.removeField.mockResolvedValue({ status: 500, error: 'down' });
    await expect(releaseFromNest('gantry-01', 'PL-9')).rejects.toThrow("release PL-9 from gantry-01's nest: down");
  });

  it('reads the plates oldest first, and an unknown gantry as an empty nest', async () => {
    knowledge.getEntry.mockResolvedValue({ status: 200, data: { data: slotsOf(entry(2, '2026-12-18T15:02:00Z'), entry(1, '2026-12-18T15:01:00Z')) } });
    expect((await nestOf('gantry-01')).map((plate) => plate.carrierId)).toEqual(['PL-1', 'PL-2']);
    knowledge.getEntry.mockResolvedValue({ status: 404 });
    expect(await nestOf('gantry-02')).toEqual([]);
  });

  it("replaces the record with the gantry's word", async () => {
    await replaceNest('gantry-01', [entry(3, '2026-12-18T15:03:00Z')]);
    expect(knowledge.storeEntry).toHaveBeenCalledWith({ domain: GANTRY_NESTS, key: 'gantry-01', data: slotsOf(entry(3, '2026-12-18T15:03:00Z')), replace: true });
  });

  it('lists every plate in every nest, page by page', async () => {
    knowledge.listEntries
      .mockResolvedValueOnce({ status: 200, data: { entries: [{ data: slotsOf(entry(1, 'a')) }], total: 201 } })
      .mockResolvedValueOnce({ status: 200, data: { entries: [{ data: slotsOf(entry(2, 'b')) }, { data: {} }], total: 201 } });
    expect([...await nestCarriers()]).toEqual(['PL-1', 'PL-2']);
    expect(knowledge.listEntries).toHaveBeenLastCalledWith({ domain: GANTRY_NESTS, limit: 200, offset: 200 });
  });
});
