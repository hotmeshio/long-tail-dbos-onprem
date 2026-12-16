import { ROUTE } from './line';
import type { Lookup } from './lookup';
import { MANUAL_LOOKUPS } from './manual-line';

export * from './lookup';
export * from './line';
export * from './manual-line';

/** Every lookup the site declares. Startup publishes each one. */
export const SITE_LOOKUPS: Lookup[] = [ROUTE, ...MANUAL_LOOKUPS];
