import { describe, expect, it } from 'vitest';

import { FLOOR_TRIAL_INPUT_SCHEMA, FLOOR_TRIAL_SUITE_INPUT_SCHEMA } from '../../../../src/config/forms/trial-form';
import { AREA, FLAVORS, faultsOf } from '../../../../src/trials';

const fields = FLOOR_TRIAL_INPUT_SCHEMA.properties as Record<string, Record<string, any>>;

describe('the Floor Trial form', () => {
  it('requires only the flavor and offers every flavor', () => {
    expect(FLOOR_TRIAL_INPUT_SCHEMA.required).toEqual(['flavor']);
    expect(fields.flavor['x-lt-options'].map((option: { value: string }) => option.value)).toEqual(FLAVORS.map((flavor) => flavor.name));
  });

  it('orders every field it declares', () => {
    expect([...FLOOR_TRIAL_INPUT_SCHEMA['x-lt-order']].sort()).toEqual(Object.keys(fields).sort());
  });

  it('shows each flavor\'s note only while that flavor is picked', () => {
    for (const flavor of FLAVORS) {
      const note = fields[`about_${flavor.name.replace(/-/g, '_')}`];
      expect(note).toMatchObject({ readOnly: true, 'x-lt-widget': 'markdown', 'x-lt-showIf': `input.flavor=${flavor.name}` });
      expect(note.default).toContain(flavor.summary);
    }
  });

  it('opens an area for the flavors that use it, by ruling out the others', () => {
    expect(fields.printerRate['x-lt-showIf']).toEqual(FLAVORS.filter((f) => !f.areas.includes(AREA.PRINTER)).map((f) => `input.flavor!=${f.name}`));
    expect(fields.stationAt['x-lt-showIf']).not.toContain('input.flavor!=custom');
    expect(fields.packagingRate['x-lt-showIf']).toContain('input.flavor!=golden');
  });

  it("offers each area's faults from the catalog, with any kind first, and tables them", () => {
    for (const [field, area] of [['printerKind', AREA.PRINTER], ['gantryKind', AREA.GANTRY], ['stationKind', AREA.STATION], ['packagingKind', AREA.PACKAGING]] as const) {
      expect(fields[field]['x-lt-options'].map((option: { value: string }) => option.value)).toEqual(['any', ...faultsOf(area).map((fault) => fault.id)]);
    }
    for (const fault of faultsOf(AREA.GANTRY)) expect(fields.gantryNotes.default).toContain(fault.label);
  });

  it('leaves the rates and kinds empty, so the flavor fills them', () => {
    for (const key of ['printerRate', 'printerKind', 'gantryRate', 'stationRate', 'stationKind', 'stationAt', 'packagingRate']) expect(fields[key]).not.toHaveProperty('default');
  });
});

describe('the Floor Trial Suite form', () => {
  it('picks flavors from the list and shows every shared setting at once', () => {
    const suite = FLOOR_TRIAL_SUITE_INPUT_SCHEMA.properties as Record<string, Record<string, any>>;
    expect(suite.flavors).toMatchObject({ type: 'array', items: { type: 'string' } });
    expect(suite.flavors['x-lt-options']).toHaveLength(FLAVORS.length);
    for (const key of ['printerRate', 'packagingRate', 'stationRoute']) expect(suite[key]).not.toHaveProperty('x-lt-showIf');
    expect([...FLOOR_TRIAL_SUITE_INPUT_SCHEMA['x-lt-order']].sort()).toEqual(Object.keys(suite).sort());
  });
});
