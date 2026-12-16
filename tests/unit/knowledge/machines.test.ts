import { describe, expect, it } from 'vitest';

import { MACHINE_LOOKUPS, PRINTER_SERVICE_REASONS, SITE_LOOKUPS, lookupId } from '../../../src/knowledge';
import { OTHER_REASON } from '../../../src/modules/constants';

describe('machine lookups', () => {
  it('reads the reasons a printer goes to servicing as `serviceReasons`, ending with other', () => {
    expect(lookupId(PRINTER_SERVICE_REASONS)).toBe('printer/service-reasons');
    expect(PRINTER_SERVICE_REASONS.as).toBe('serviceReasons');
    expect(PRINTER_SERVICE_REASONS.data.items.at(-1)).toEqual({ value: OTHER_REASON, label: 'Other' });
  });

  it('publishes every machine lookup with the rest of the site, each once', () => {
    const ids = SITE_LOOKUPS.map(lookupId);
    expect(MACHINE_LOOKUPS.every((lookup) => ids.includes(lookupId(lookup)))).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
