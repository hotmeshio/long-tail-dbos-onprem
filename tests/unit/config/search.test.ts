import { describe, expect, it } from 'vitest';

import { scanSchemes } from '../../../src/config/scan-schemes';
import { search } from '../../../src/config/search';
import { SCAN_SCHEME } from '../../../src/modules/constants';

describe('search', () => {
  it('turns on the header search', () => {
    expect(search.enabled).toBe(true);
  });

  it('finds a unit first, then an order, a sales order, a printer or a plate', () => {
    expect(search.facets).toEqual(['unitId', 'orderId', 'salesOrderId', 'serialNumber', 'carrierId']);
  });

  it('finds by every row facet a scan targets', () => {
    for (const scheme of scanSchemes.filter((s) => s.version !== SCAN_SCHEME.BADGE)) {
      expect(search.facets).toContain(scheme.target_facet);
    }
  });
});
