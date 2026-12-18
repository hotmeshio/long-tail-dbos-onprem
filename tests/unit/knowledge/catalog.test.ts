import { describe, expect, it } from 'vitest';

import { ADDONS, ADDON_IDS, SITE_LOOKUPS, addOnChecks, lookupId } from '../../../src/knowledge';
import { ROLE } from '../../../src/modules/constants';

const CATALOG = ADDONS.data.items;
const A = { orderId: 'A-1040', frames: 2, addons: ['textured-finish', 'temple-engraving'] };
const B = { orderId: 'A-1041', frames: 1, addons: [] };

describe('the add-on catalog', () => {
  it('is a lookup the site publishes, read as `addons`', () => {
    expect(lookupId(ADDONS)).toBe('catalog/addons');
    expect(ADDONS.as).toBe('addons');
    expect(SITE_LOOKUPS).toContain(ADDONS);
  });

  it('names each add-on by a unique slug, with a check and the stations that check it', () => {
    expect(new Set(ADDON_IDS).size).toBe(ADDON_IDS.length);
    for (const addOn of CATALOG) {
      expect(addOn.check).toBeTruthy();
      expect(addOn.checkAt.length).toBeGreaterThan(0);
    }
  });
});

describe('addOnChecks', () => {
  it('asks quality inspecting for every add-on of every order, in catalog order, one checkbox each', () => {
    expect(addOnChecks([A, B], CATALOG, ROLE.QUALITY_INSPECTING)).toEqual([
      { id: 'addon:A-1040:temple-engraving', label: 'A-1040 (2 frames): Engraving is crisp and spelled as ordered on the left temple' },
      { id: 'addon:A-1040:textured-finish', label: 'A-1040 (2 frames): Texture covers the frame front with no smooth patches' },
    ]);
  });

  it('asks a station only for the add-ons it checks', () => {
    expect(addOnChecks([A], CATALOG, ROLE.HAND_TRIMMING).map((item) => item.id)).toEqual(['addon:A-1040:textured-finish']);
    expect(addOnChecks([A], CATALOG, ROLE.GLUING)).toEqual([]);
  });

  it('asks for nothing when no order carries an add-on', () => {
    expect(addOnChecks([B], CATALOG, ROLE.QUALITY_INSPECTING)).toEqual([]);
  });

  it('checks an add-on the pinned catalog no longer names at every station, by its slug', () => {
    const order = { orderId: 'A-1', frames: 1, addons: ['gold-tips'] };
    expect(addOnChecks([order], CATALOG, ROLE.GLUING)).toEqual([{ id: 'addon:A-1:gold-tips', label: 'A-1 (1 frame): add-on gold-tips' }]);
  });
});
