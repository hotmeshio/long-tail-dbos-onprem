/**
 * A machine's settings: the facts the site keeps about it and changes when it
 * is serviced. Declared once, here, and used by every form that sets them:
 * Provision Machine onboards a machine with them, and each servicing form
 * signs a machine back with them. Add a setting here and both offer it.
 */

import type { MachineDef, Machines } from '@hotmeshio/long-tail';

type MachineChange = Machines.MachineChange;

import { FLEET, LINE_DEFAULT, NOZZLE_DEFAULT, PLATE_TYPE_DEFAULT, type FleetId } from '../modules/constants';

/** The cells a site's machines work in, by purpose. A cell can span fleets and lines. */
export const CELLS = [
  { value: 'print', label: 'Print' },
  { value: 'addon', label: 'Add-on' },
  { value: 'finishing', label: 'Finishing' },
  { value: 'manual-print', label: 'Manual print' },
] as const;
export type CellId = typeof CELLS[number]['value'];

/** The cell a machine starts in when none is named. */
export const CELL_OF_FLEET: Record<FleetId, CellId> = {
  [FLEET.PRINTER]: 'print',
  [FLEET.GANTRY]: 'print',
  [FLEET.MOUNTER]: 'finishing',
  [FLEET.EDGER]: 'finishing',
  [FLEET.INSPECTOR]: 'finishing',
};

export const FILAMENTS = ['PLA', 'PETG'] as const;
export const NOZZLES = ['0.2', '0.4', '0.6', '0.8'] as const;

/** A machine's settings, by name. The line is the definition's; the rest are attributes. */
export interface MachineSettings {
  line?: string;
  cell?: string;
  position?: number;
  filament?: string;
  nozzle?: string;
  plateType?: string;
}

/** The settings each fleet's machines are serviced with. */
export const SETTINGS_OF_FLEET: Record<FleetId, (keyof MachineSettings)[]> = {
  [FLEET.PRINTER]: ['line', 'cell', 'position', 'filament', 'nozzle'],
  [FLEET.GANTRY]: ['line', 'cell', 'plateType'],
  [FLEET.MOUNTER]: ['line', 'cell'],
  [FLEET.EDGER]: ['line', 'cell'],
  [FLEET.INSPECTOR]: ['line', 'cell'],
};

/** The tags each fleet's rows carry as facets, from the registry. */
export const FACETS_OF_FLEET: Record<FleetId, string[]> = {
  [FLEET.PRINTER]: ['line', 'cell', 'position', 'model', 'filament', 'nozzle'],
  [FLEET.GANTRY]: ['line', 'cell', 'plateType'],
  [FLEET.MOUNTER]: ['line', 'cell'],
  [FLEET.EDGER]: ['line', 'cell'],
  [FLEET.INSPECTOR]: ['line', 'cell'],
};

/** What no two machines in a fleet may share: a printer's place in its row, one gantry per line. */
export const UNIQUE_OF_FLEET: Partial<Record<FleetId, string[][]>> = {
  [FLEET.PRINTER]: [['line', 'position']],
  [FLEET.GANTRY]: [['line']],
};

const LINE_PATTERN = '^[a-z0-9]+(-[a-z0-9]+)*$';
const ATTRIBUTE_SETTINGS = ['cell', 'position', 'filament', 'nozzle', 'plateType'] as const;

/**
 * The settings as form fields, each shown for the fleets that keep it. `fleetPath` is where
 * the form reads the fleet: `input.fleetId` on Provision Machine.
 */
export function machineSettingFields(fleetPath: string, section: string): Record<string, Record<string, unknown>> {
  // A condition list holds when every entry does, so a field shown for some fleets is hidden for each of the others.
  const showFor = (key: keyof MachineSettings) => {
    const others = (Object.keys(SETTINGS_OF_FLEET) as FleetId[]).filter((f) => !SETTINGS_OF_FLEET[f].includes(key));
    return others.length ? { 'x-lt-showIf': others.map((f) => `${fleetPath}!=${f}`) } : {};
  };
  return {
    line: {
      type: 'string', title: 'Line', description: 'The production line it serves', default: LINE_DEFAULT,
      pattern: LINE_PATTERN, 'x-lt-pattern-error': 'Lowercase letters, digits and dashes', 'x-lt-section': section,
    },
    cell: {
      type: 'string', title: 'Cell', description: 'The cell it works in, for a purpose such as add-on work',
      'x-lt-options': CELLS.map((c) => ({ ...c })), 'x-lt-section': section,
    },
    position: {
      type: 'integer', title: 'Position', description: 'Its place in the printer row, counted from 1; the gantry travels by it',
      minimum: 1, 'x-lt-section': section, ...showFor('position'),
    },
    filament: {
      type: 'string', title: 'Filament', description: 'The material loaded', enum: [...FILAMENTS], default: FILAMENTS[0],
      'x-lt-section': section, ...showFor('filament'),
    },
    nozzle: {
      type: 'string', title: 'Nozzle', description: 'The nozzle fitted, in millimetres', enum: [...NOZZLES], default: NOZZLE_DEFAULT,
      'x-lt-section': section, ...showFor('nozzle'),
    },
    plateType: {
      type: 'string', title: 'Plate type', description: 'The one plate type the gantry handles', default: PLATE_TYPE_DEFAULT,
      'x-lt-section': section, ...showFor('plateType'),
    },
  };
}

/** A machine's settings as the registry holds them, for the fleet's keys. */
export function settingsOf(fleetId: FleetId, machine: MachineDef): MachineSettings {
  const settings: Record<string, unknown> = { line: machine.line };
  for (const key of ATTRIBUTE_SETTINGS) settings[key] = machine.attributes?.[key];
  return Object.fromEntries(SETTINGS_OF_FLEET[fleetId].filter((k) => settings[k] !== undefined).map((k) => [k, settings[k]])) as MachineSettings;
}

/** The change that takes a machine from `before` to the settings a person gave, naming only what differs. */
export function settingsChange(fleetId: FleetId, before: MachineSettings, given: Partial<MachineSettings>): MachineChange {
  const change: MachineChange = {};
  const set: Record<string, string | number | boolean> = {};
  for (const key of SETTINGS_OF_FLEET[fleetId]) {
    const value = given[key];
    if (value === undefined || value === null || value === '' || value === before[key]) continue;
    if (key === 'line') change.line = String(value);
    else set[key] = key === 'position' ? Number(value) : value;
  }
  if (Object.keys(set).length) change.attributes = { set };
  return change;
}

/** Whether a change names anything. */
export const changesAnything = (change: MachineChange): boolean => change.line !== undefined || !!change.attributes;

/** The fields one fleet's servicing form offers: its settings, without per-fleet conditions. */
export function serviceSettingFields(fleetId: FleetId, section: string): Record<string, Record<string, unknown>> {
  const fields = machineSettingFields('metadata.fleetId', section);
  return Object.fromEntries(SETTINGS_OF_FLEET[fleetId].map((key) => {
    const { 'x-lt-showIf': _shown, default: _default, ...field } = fields[key];
    return [key, field];
  }));
}
