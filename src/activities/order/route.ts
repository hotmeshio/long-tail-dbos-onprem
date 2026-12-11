import { KnowledgeApi } from '@hotmeshio/long-tail';

import { LINE_ROUTE, type LineRoute, type PinnedRoute } from '../../floor/line-route';

interface Entry { data?: LineRoute; current_version?: number }

/** The line's route as it stands now, with the edition the caller pins. */
export async function readLineRoute(): Promise<PinnedRoute> {
  const result = await KnowledgeApi.getEntry({ domain: LINE_ROUTE.domain, key: LINE_ROUTE.key });
  const entry = result.data as Entry | null | undefined;
  if (result.status >= 400 || !entry?.data?.stations?.length || !entry.current_version) {
    throw new Error(`no line route in knowledge ${LINE_ROUTE.domain}/${LINE_ROUTE.key}: ${result.error ?? 'missing'}`);
  }
  return { ...entry.data, version: entry.current_version };
}
