import { KnowledgeApi } from '@hotmeshio/long-tail';

import { GANTRY_NESTS } from '../../modules/constants';

/** A printed plate the site knows is in a gantry's nest, waiting for its `product_exit`. */
export interface NestEntry {
  carrierId: string;
  actionId: string | null;
  /** The finished print it came from. */
  processJobId: string | null;
  unitId: string | null;
  printer: string | null;
  unloadedAt: string;
}

interface NestRecord { slots?: Record<string, Omit<NestEntry, 'carrierId'>> }

const PAGE = 200;

function check(result: { status: number; error?: unknown }, what: string): void {
  if (result.status >= 400) throw new Error(`${what}: ${result.error ?? result.status}`);
}

/** A plate the gantry took off a printer goes into its nest. */
export async function keepInNest(machineId: string, entry: NestEntry): Promise<NestEntry> {
  const { carrierId, ...slot } = entry;
  check(await KnowledgeApi.setField({ domain: GANTRY_NESTS, key: machineId, path: `slots.${carrierId}`, value: slot }), `keep ${carrierId} in ${machineId}'s nest`);
  return entry;
}

/** A plate left the nest onto the outfeed. A plate the record never held leaves nothing to clear. */
export async function releaseFromNest(machineId: string, carrierId: string): Promise<{ released: boolean }> {
  const removed = await KnowledgeApi.removeField({ domain: GANTRY_NESTS, key: machineId, path: `slots.${carrierId}` });
  if (removed.status === 404) return { released: false };
  check(removed, `release ${carrierId} from ${machineId}'s nest`);
  return { released: true };
}

const entriesOf = (record: NestRecord | null | undefined): NestEntry[] =>
  Object.entries(record?.slots ?? {})
    .map(([carrierId, slot]) => ({ carrierId, ...slot }))
    .sort((a, b) => a.unloadedAt.localeCompare(b.unloadedAt));

/** The plates the site knows are in a gantry's nest, oldest first. */
export async function nestOf(machineId: string): Promise<NestEntry[]> {
  const read = await KnowledgeApi.getEntry({ domain: GANTRY_NESTS, key: machineId });
  if (read.status === 404) return [];
  check(read, `read ${machineId}'s nest`);
  return entriesOf((read.data as { data?: NestRecord } | null | undefined)?.data);
}

/** The gantry said what its nest holds: that replaces the site's record. */
export async function replaceNest(machineId: string, entries: NestEntry[]): Promise<NestEntry[]> {
  const slots = Object.fromEntries(entries.map(({ carrierId, ...slot }) => [carrierId, slot]));
  check(await KnowledgeApi.storeEntry({ domain: GANTRY_NESTS, key: machineId, data: { slots }, replace: true }), `replace ${machineId}'s nest`);
  return entries;
}

/** Every plate still in any gantry's nest. */
export async function nestCarriers(): Promise<Set<string>> {
  const carriers = new Set<string>();
  for (let offset = 0; ; offset += PAGE) {
    const read = await KnowledgeApi.listEntries({ domain: GANTRY_NESTS, limit: PAGE, offset });
    check(read, 'read the gantry nests');
    const { entries = [], total = 0 } = (read.data ?? {}) as { entries?: Array<{ data?: NestRecord }>; total?: number };
    for (const entry of entries) for (const slot of entriesOf(entry.data)) carriers.add(slot.carrierId);
    if (offset + PAGE >= total) return carriers;
  }
}
