import { KnowledgeApi } from '@hotmeshio/long-tail';

import type { Pinned } from '../../knowledge';

interface Entry { data?: unknown; current_version?: number }

/** The edition of each lookup in force now, with its data, for a run to pin. Ids are `domain/key`. */
export async function pinLookups(ids: string[]): Promise<Pinned> {
  const pinned: Pinned = {};
  for (const id of ids) {
    const [domain, key] = id.split('/');
    const result = await KnowledgeApi.getEntry({ domain, key });
    const entry = result.data as Entry | null | undefined;
    if (result.status >= 400 || !entry?.current_version || entry.data == null) {
      throw new Error(`no lookup ${id} in knowledge: ${result.error ?? 'missing'}`);
    }
    pinned[id] = { version: entry.current_version, data: entry.data };
  }
  return pinned;
}
