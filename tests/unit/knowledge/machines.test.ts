import { describe, expect, it } from 'vitest';

import {
  GANTRY_LOOKUPS, GANTRY_SERVICE_REASONS, MACHINE_LOOKUPS, PRINTER_DEFECTS, PRINTER_LOOKUPS, PRINTER_SERVICE_REASONS, SITE_LOOKUPS, lookupId,
} from '../../../src/knowledge';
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

describe('what the twins pin', () => {
  it("pins a printer's service reasons and defects, and the gantry's service reasons, each read by the name its Step In form uses", () => {
    expect(PRINTER_LOOKUPS.map(lookupId)).toEqual(['printer/service-reasons', 'printer/defects']);
    expect(PRINTER_DEFECTS.as).toBe('defects');
    expect(GANTRY_LOOKUPS.map(lookupId)).toEqual(['gantry/service-reasons']);
    expect(GANTRY_SERVICE_REASONS.data.items.at(-1)?.value).toBe(OTHER_REASON);
  });
});
