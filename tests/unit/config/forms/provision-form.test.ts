import { describe, expect, it } from 'vitest';

import { PROVISION_MACHINE_INPUT_SCHEMA as schema } from '../../../../src/config/forms/provision-form';
import { tutorialMachines } from '../../../../src/floor/tutorial-floor';
import { FLEET, PROCESS } from '../../../../src/modules/constants';

const fields = schema.properties;

describe('PROVISION_MACHINE_INPUT_SCHEMA', () => {
  it('orders every field it declares', () => {
    expect([...schema['x-lt-order']].sort()).toEqual(Object.keys(fields).sort());
  });

  it('requires only fields it declares', () => {
    for (const name of schema.required) expect(fields).toHaveProperty(name);
  });

  it('offers each fleet by name', () => {
    expect(fields.fleetId['x-lt-options'].map((option) => option.value)).toEqual([FLEET.PRINTERS, FLEET.GANTRY, FLEET.STATIONS]);
  });

  it('shows the printer fields for a printer and the station fields for a station', () => {
    for (const name of ['position', 'model', 'filament'] as const) expect(fields[name]['x-lt-showIf']).toBe('input.fleetId=printers');
    for (const name of ['process', 'recipe'] as const) expect(fields[name]['x-lt-showIf']).toBe('input.fleetId=stations');
  });

  it('offers the station processes', () => {
    expect(fields.process.enum).toEqual([PROCESS.EDGING, PROCESS.MOUNTING, PROCESS.INSPECTING]);
  });

  it('covers every key the tutorial machines send, and accepts their ids', () => {
    const idPattern = new RegExp(fields.machineId.pattern);
    const serialPattern = new RegExp(fields.serialNumber.pattern);
    for (const request of tutorialMachines) {
      for (const key of Object.keys(request)) expect(fields).toHaveProperty(key);
      expect(request.machineId).toMatch(idPattern);
      expect(request.serialNumber ?? '').toMatch(serialPattern);
    }
  });
});
