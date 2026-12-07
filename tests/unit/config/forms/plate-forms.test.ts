import { describe, expect, it } from 'vitest';

import { PLATE_IN_INPUT_SCHEMA, PLATE_OUT_INPUT_SCHEMA } from '../../../../src/config/forms/plate-forms';
import { STATION_STATUS } from '../../../../src/modules/constants';

describe('plate forms', () => {
  it.each([PLATE_IN_INPUT_SCHEMA, PLATE_OUT_INPUT_SCHEMA])('orders every field and requires only declared ones', (schema) => {
    expect([...schema['x-lt-order']].sort()).toEqual(Object.keys(schema.properties).sort());
    for (const name of schema.required) expect(schema.properties).toHaveProperty(name);
  });

  it('asks Plate In for the station and the plate', () => {
    expect(PLATE_IN_INPUT_SCHEMA.required).toEqual(['machineId', 'plateSerial']);
  });

  it('offers each outcome by name on Plate Out', () => {
    const { outcome } = PLATE_OUT_INPUT_SCHEMA.properties;
    expect(outcome.enum).toEqual([STATION_STATUS.PASS, STATION_STATUS.FAIL, STATION_STATUS.REJECTED]);
    expect(outcome['x-lt-options'].map((option) => option.value)).toEqual([...outcome.enum]);
  });

  it('asks for the fail reason only on a fail', () => {
    expect(PLATE_OUT_INPUT_SCHEMA.properties.failReason['x-lt-showIf']).toBe('input.outcome=FAIL');
    expect(PLATE_OUT_INPUT_SCHEMA.required).not.toContain('failReason');
  });

  it('accepts a station id and refuses a serial in its place', () => {
    const pattern = new RegExp(PLATE_IN_INPUT_SCHEMA.properties.machineId.pattern);
    expect('edge-01').toMatch(pattern);
    expect('EDGE 01').not.toMatch(pattern);
  });
});
