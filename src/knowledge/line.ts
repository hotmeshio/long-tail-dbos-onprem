import { SITE_ROUTE, type LineRoute } from '../floor/line-route';
import type { Choices, Lookup } from './lookup';

/** The automated line's lists. */
export const LINE_DOMAIN = 'line';

/** The stations a unit meets after printing, and the steps a person may send it to. */
export const ROUTE: Lookup<LineRoute> = { domain: LINE_DOMAIN, key: 'route', as: 'route', data: SITE_ROUTE };

/** Why final inspection turns a unit back; read as `lookup.reasons`. */
export const REJECT_REASONS: Lookup<Choices> = {
  domain: LINE_DOMAIN,
  key: 'reject-reasons',
  as: 'reasons',
  data: {
    items: [
      { value: 'cosmetic', label: 'Cosmetic defect' },
      { value: 'fit', label: 'Lens fit' },
      { value: 'prescription', label: 'Prescription out of tolerance' },
      { value: 'damaged', label: 'Damaged' },
    ],
  },
};

/** Every automated line lookup. */
export const LINE_LOOKUPS: Lookup[] = [ROUTE, REJECT_REASONS];
