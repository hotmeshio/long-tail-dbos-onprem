import { describe, expect, it } from 'vitest';

import {
  CELLS, CELL_OF_FLEET, SETTINGS_OF_FLEET, changesAnything, machineSettingFields, serviceSettingFields, settingsChange, settingsOf,
} from '../../../src/config/machine-settings';
import { FLEET } from '../../../src/modules/constants';

// A machine's settings, declared once: onboarding and servicing forms both
// offer them, and a sign-back writes only the ones that changed.

const printer = { machineId: 'p1s-03', process: 'print', description: 'x', cycleSec: 5, line: 'line-01', attributes: { position: 3, cell: 'print', filament: 'PLA', nozzle: '0.4', model: 'P1S' } };

describe('machine settings', () => {
  it('reads a machine\'s settings for its fleet\'s keys', () => {
    expect(settingsOf(FLEET.PRINTER, printer as never)).toEqual({ line: 'line-01', position: 3, cell: 'print', filament: 'PLA', nozzle: '0.4' });
    expect(settingsOf(FLEET.EDGER, { ...printer, attributes: { cell: 'finishing' } } as never)).toEqual({ line: 'line-01', cell: 'finishing' });
  });

  it('changes only what differs, the line on the machine and the rest as attributes', () => {
    const before = settingsOf(FLEET.PRINTER, printer as never);
    expect(settingsChange(FLEET.PRINTER, before, { ...before, line: 'line-02', position: '1' as unknown as number, cell: 'addon' }))
      .toEqual({ line: 'line-02', attributes: { set: { position: 1, cell: 'addon' } } });
    expect(changesAnything(settingsChange(FLEET.PRINTER, before, before))).toBe(false);
  });

  it('ignores an empty answer and a key the fleet does not keep', () => {
    expect(settingsChange(FLEET.EDGER, { line: 'line-01' }, { line: '', filament: 'PETG' })).toEqual({});
  });

  it('shows each setting on Provision Machine for the fleets that keep it', () => {
    const fields = machineSettingFields('input.fleetId', 'The machine');
    expect(fields.line['x-lt-showIf']).toBeUndefined();
    expect(fields.position['x-lt-showIf']).toEqual(['input.fleetId!=gantry', 'input.fleetId!=mounter', 'input.fleetId!=edger', 'input.fleetId!=inspector']);
    expect((fields.cell['x-lt-options'] as { value: string }[]).map((c) => c.value)).toEqual(CELLS.map((c) => c.value));
  });

  it('gives each servicing form its fleet\'s settings, filled from the registry rather than defaults', () => {
    for (const fleetId of Object.values(FLEET)) {
      const fields = serviceSettingFields(fleetId, 'Its settings now');
      expect(Object.keys(fields)).toEqual(SETTINGS_OF_FLEET[fleetId]);
      for (const field of Object.values(fields)) expect(field).not.toHaveProperty('default');
      expect(CELL_OF_FLEET[fleetId]).toBeDefined();
    }
  });
});
