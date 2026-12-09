import type { LTStartConfig } from '@hotmeshio/long-tail';

/** The header search: find every row of a unit, an order, a sales order, a printer or a plate by its facet. */
export const search: NonNullable<LTStartConfig['search']> = {
  enabled: true,
  facets: ['unitId', 'orderId', 'salesOrderId', 'serialNumber', 'carrierId'],
};
