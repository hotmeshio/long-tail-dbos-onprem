import { KnowledgeApi } from '@hotmeshio/long-tail';

import { MANUAL_LOOKUP_DOMAIN, MANUAL_LOOKUPS, type PinnedLookups } from '../../floor/manual-lookups';

/** The edition of each manual line list in force now, for a set to pin. */
export async function readManualLookups(): Promise<PinnedLookups> {
  const pinned: PinnedLookups = {};
  for (const { key } of MANUAL_LOOKUPS) {
    const result = await KnowledgeApi.getEntry({ domain: MANUAL_LOOKUP_DOMAIN, key });
    const entry = result.data as { current_version?: number } | null | undefined;
    if (result.status >= 400 || !entry?.current_version) {
      throw new Error(`no manual line list in knowledge ${MANUAL_LOOKUP_DOMAIN}/${key}: ${result.error ?? 'missing'}`);
    }
    pinned[key] = entry.current_version;
  }
  return pinned;
}
