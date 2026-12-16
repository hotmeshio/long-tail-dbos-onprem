import { SITE_ROUTE, type LineRoute } from '../floor/line-route';
import type { Lookup } from './lookup';

/** The automated line's lists. */
export const LINE_DOMAIN = 'line';

/** The stations a unit meets after printing, and the steps a person may send it to. */
export const ROUTE: Lookup<LineRoute> = { domain: LINE_DOMAIN, key: 'route', as: 'route', data: SITE_ROUTE };
