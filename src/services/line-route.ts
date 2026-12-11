import { KnowledgeApi } from '@hotmeshio/long-tail';

import { LINE_ROUTE, type LineRoute } from '../floor/line-route';

/** Write the site's route; an unchanged route keeps its edition. Returns the current edition. */
export async function publishLineRoute(route: LineRoute): Promise<number> {
  const result = await KnowledgeApi.storeEntry({ domain: LINE_ROUTE.domain, key: LINE_ROUTE.key, data: { ...route }, replace: true });
  const stored = result.data as { current_version?: number } | undefined;
  if (result.status >= 400 || !stored?.current_version) throw new Error(`publish line route: ${result.error ?? result.status}`);
  return stored.current_version;
}
