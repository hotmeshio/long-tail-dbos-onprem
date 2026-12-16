import { describe, expect, it } from 'vitest';

import { dataOf, lookupId, refsOf, type Lookup } from '../../../src/knowledge';

const CHECKS: Lookup<{ items: string[] }> = { domain: 'd', key: 'checks-a', as: 'checks', data: { items: ['x'] } };
const REASONS: Lookup<{ items: string[] }> = { domain: 'd', key: 'reasons-a', as: 'reasons', data: { items: ['y'] } };
const PINNED = { 'd/checks-a': { version: 4, data: { items: ['x', 'z'] } }, 'd/reasons-a': { version: 2, data: { items: ['y'] } } };

describe('lookups', () => {
  it('names a lookup by its domain and key', () => {
    expect(lookupId(CHECKS)).toBe('d/checks-a');
  });

  it('refers a row to the editions the run pinned, each read by its name', () => {
    expect(refsOf(PINNED, CHECKS, REASONS)).toEqual([
      { domain: 'd', key: 'checks-a', version: 4, as: 'checks' },
      { domain: 'd', key: 'reasons-a', version: 2, as: 'reasons' },
    ]);
  });

  it('reads the data of the pinned edition, not the data code declares now', () => {
    expect(dataOf(PINNED, CHECKS)).toEqual({ items: ['x', 'z'] });
  });

  it('throws for a lookup the run never pinned', () => {
    const other: Lookup = { domain: 'd', key: 'other', as: 'other', data: {} };
    expect(() => refsOf(PINNED, other)).toThrow('lookup d/other was not pinned');
    expect(() => dataOf(PINNED, other)).toThrow('lookup d/other was not pinned');
  });
});
