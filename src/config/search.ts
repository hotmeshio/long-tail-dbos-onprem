import type { LTStartConfig } from '@hotmeshio/long-tail';

/** The header search: find every row of an order, a printer, a plate or a bin by its facet. */
export const search: NonNullable<LTStartConfig['search']> = {
  enabled: true,
  facets: ['orderId', 'serialNumber', 'binKey', 'plateSerial'],
};
