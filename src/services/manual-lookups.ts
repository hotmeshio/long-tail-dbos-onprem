import { KnowledgeApi } from '@hotmeshio/long-tail';

import { MANUAL_LOOKUP_DOMAIN, MANUAL_LOOKUPS, type PinnedLookups } from '../floor/manual-lookups';

/** Write the manual line's lists; an unchanged list keeps its edition. Returns each list's current edition. */
export async function publishManualLookups(): Promise<PinnedLookups> {
  const pinned: PinnedLookups = {};
  for (const { key, data } of MANUAL_LOOKUPS) {
    const result = await KnowledgeApi.storeEntry({ domain: MANUAL_LOOKUP_DOMAIN, key, data, replace: true });
    const stored = result.data as { current_version?: number } | undefined;
    if (result.status >= 400 || !stored?.current_version) throw new Error(`publish ${MANUAL_LOOKUP_DOMAIN}/${key}: ${result.error ?? result.status}`);
    pinned[key] = stored.current_version;
  }
  return pinned;
}
