import { ADDONS } from './catalog';
import { LINE_LOOKUPS } from './line';
import type { Lookup } from './lookup';
import { MACHINE_LOOKUPS } from './machines';
import { MANUAL_LOOKUPS } from './manual-line';

export * from './lookup';
export * from './catalog';
export * from './line';
export * from './machines';
export * from './manual-line';

/** Every lookup the site declares. Startup publishes each one. */
export const SITE_LOOKUPS: Lookup[] = [ADDONS, ...LINE_LOOKUPS, ...MANUAL_LOOKUPS, ...MACHINE_LOOKUPS];
