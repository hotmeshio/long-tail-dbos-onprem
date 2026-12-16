import { lookupId, type Lookup, type Pinned } from '../../src/knowledge';

/** Lookups as a run pins them: each at `version`, with the data code declares. */
export function pinnedAt(version: number, ...lookups: Lookup[]): Pinned {
  return Object.fromEntries(lookups.map((lookup) => [lookupId(lookup), { version, data: lookup.data }]));
}
