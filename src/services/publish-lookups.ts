import { KnowledgeApi } from '@hotmeshio/long-tail';

import { lookupId, type Lookup } from '../knowledge';

/** Write each lookup as code declares it; an unchanged list keeps its edition. Returns each lookup's current edition. */
export async function publishLookups(lookups: readonly Lookup[]): Promise<Record<string, number>> {
  const editions: Record<string, number> = {};
  for (const lookup of lookups) {
    const { domain, key, data } = lookup;
    const result = await KnowledgeApi.storeEntry({ domain, key, data: data as Record<string, unknown>, replace: true });
    const stored = result.data as { current_version?: number } | undefined;
    if (result.status >= 400 || !stored?.current_version) throw new Error(`publish ${lookupId(lookup)}: ${result.error ?? result.status}`);
    editions[lookupId(lookup)] = stored.current_version;
  }
  return editions;
}
