import type { BrokerContext } from '@hotmeshio/long-tail';
import { vi } from 'vitest';

import type { BrokerRow } from '../../src/brokers/rows';

type Read = { status: number; data?: unknown; error?: string };
type Query = { role: string } & Record<string, unknown>;

export const page = (rows: BrokerRow[]): Read => ({ status: 200, data: { escalations: rows } });
export const refusedRead = (error = 'forbidden'): Read => ({ status: 403, error });

/** A broker context over scripted reads: one result per role, and a bind that answers `bound`. */
export function fakeBrokerContext(reads: Record<string, Read> = {}, bound: boolean | ((needId: string) => boolean) = true) {
  const read = async (query: Query) => reads[query.role] ?? page([]);
  const escalations = {
    listAvailable: vi.fn(read),
    searchByFacets: vi.fn(read),
    bind: vi.fn(async (input: { need: { id: string } }) => ({
      status: 200,
      data: { bound: typeof bound === 'function' ? bound(input.need.id) : bound },
    })),
  };
  const controller = new AbortController();
  const ctx = { name: 'test', lt: { escalations }, signal: controller.signal } as unknown as BrokerContext;
  return { ctx, escalations, controller };
}
