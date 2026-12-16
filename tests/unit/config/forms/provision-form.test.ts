import { describe, expect, it } from 'vitest';

import { PROVISION_MACHINE_INPUT_SCHEMA as schema } from '../../../../src/config/forms/provision-form';
import { tutorialMachines } from '../../../../src/floor/tutorial-floor';
import { FLEET } from '../../../../src/modules/constants';

const fields = schema.properties as Record<string, any>;

describe('PROVISION_MACHINE_INPUT_SCHEMA', () => {
  it('orders every field it declares', () => {
    expect([...schema['x-lt-order']].sort()).toEqual(Object.keys(fields).sort());
  });

  it('requires only fields it declares', () => {
    for (const name of schema.required) expect(fields).toHaveProperty(name);
  });

  it('offers each fleet by name', () => {
    expect(fields.fleetId['x-lt-options'].map((option: { value: string }) => option.value)).toEqual([FLEET.PRINTER, FLEET.GANTRY, FLEET.MOUNTER, FLEET.EDGER, FLEET.INSPECTOR]);
  });

  it('shows the printer fields for a printer and the station fields for a station', () => {
    expect(fields.model['x-lt-showIf']).toBe('input.fleetId=printer');
    const printerOnly = ['input.fleetId!=gantry', 'input.fleetId!=mounter', 'input.fleetId!=edger', 'input.fleetId!=inspector'];
    for (const name of ['position', 'filament', 'nozzle'] as const) expect(fields[name]['x-lt-showIf']).toEqual(printerOnly);
    expect(fields.plateType['x-lt-showIf']).toEqual(['input.fleetId!=printer', 'input.fleetId!=mounter', 'input.fleetId!=edger', 'input.fleetId!=inspector']);
    expect(fields.recipe['x-lt-showIf']).toEqual(['input.fleetId!=printer', 'input.fleetId!=gantry']);
  });

  it('asks every machine for its line, line-01 by default, and the cell it works in', () => {
    expect(fields.line).toMatchObject({ default: 'line-01' });
    expect(fields.cell['x-lt-options'].map((option: { value: string }) => option.value)).toEqual(['print', 'addon', 'finishing', 'manual-print']);
    expect(fields.cell['x-lt-showIf']).toBeUndefined();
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
