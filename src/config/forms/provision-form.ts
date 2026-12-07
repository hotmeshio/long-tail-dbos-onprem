import { PRINTER_DEFAULTS, STATION_PROCESSES } from '../../floor/machine-request';
import { FLEET, type FleetId } from '../../modules/constants';

const SECTION_MACHINE = 'The machine';
const SECTION_PRINTER = 'The printer';
const SECTION_STATION = 'The station';

const showFor = (fleetId: FleetId) => `input.fleetId=${fleetId}`;

/** The Provision Machine form. Its values are the `MachineRequest` the workflow receives. */
export const PROVISION_MACHINE_INPUT_SCHEMA = {
  type: 'object',
  'x-lt-layout': 'two-column',
  'x-lt-help': [
    '## Provision a machine',
    '',
    'Adding **{{input.machineId}}** to **{{input.fleetId}}**',
    '',
    '| Fleet | Machine | What happens next |',
    '|---|---|---|',
    '| printers | A frame printer | Its twin asks the gantry for a blank plate, then offers the printer to orders |',
    '| gantry | The plate gantry | Its twin waits for the next printer to serve |',
    '| stations | An edger, mounter or inspector | Its twin runs and takes plates as they arrive |',
    '',
    'The machine id is the name the machine uses on MQTT. The serial number is what its label and its scans read.',
  ].join('\n'),
  'x-lt-order': ['fleetId', 'machineId', 'serialNumber', 'description', 'position', 'model', 'filament', 'process', 'recipe'],
  required: ['fleetId', 'machineId', 'position', 'process', 'recipe'],
  properties: {
    fleetId: {
      type: 'string',
      title: 'Fleet',
      description: 'The kind of machine',
      'x-lt-options': [
        { value: FLEET.PRINTERS, label: 'Printer' },
        { value: FLEET.GANTRY, label: 'Gantry' },
        { value: FLEET.STATIONS, label: 'Station' },
      ],
      default: FLEET.PRINTERS,
      'x-lt-section': SECTION_MACHINE,
    },
    machineId: {
      type: 'string',
      title: 'Machine id',
      description: 'The name the machine uses on MQTT, such as p1s-04',
      pattern: '^[a-z0-9]+(-[a-z0-9]+)*$',
      'x-lt-pattern-error': 'Lowercase letters, digits and dashes',
      'x-lt-section': SECTION_MACHINE,
    },
    serialNumber: {
      type: 'string',
      title: 'Serial number',
      description: 'What the label reads, such as PRN-004; the machine id when left empty',
      pattern: '^[A-Za-z0-9-]*$',
      'x-lt-pattern-error': 'Letters, digits and dashes',
      'x-lt-section': SECTION_MACHINE,
    },
    description: {
      type: 'string',
      title: 'Description',
      description: 'A line for the Machines page',
      'x-lt-section': SECTION_MACHINE,
    },
    position: {
      type: 'integer',
      title: 'Position',
      description: 'Its place in the printer row, counted from 1; the gantry travels by it',
      minimum: 1,
      'x-lt-section': SECTION_PRINTER,
      'x-lt-showIf': showFor(FLEET.PRINTERS),
    },
    model: {
      type: 'string',
      title: 'Model',
      description: 'Orders ask for a printer by model',
      default: PRINTER_DEFAULTS.model,
      'x-lt-section': SECTION_PRINTER,
      'x-lt-showIf': showFor(FLEET.PRINTERS),
    },
    filament: {
      type: 'string',
      title: 'Filament',
      description: 'The material loaded',
      enum: ['PLA', 'PETG'],
      default: PRINTER_DEFAULTS.filament,
      'x-lt-section': SECTION_PRINTER,
      'x-lt-showIf': showFor(FLEET.PRINTERS),
    },
    process: {
      type: 'string',
      title: 'Process',
      description: 'The step this station works',
      enum: STATION_PROCESSES,
      'x-lt-section': SECTION_STATION,
      'x-lt-showIf': showFor(FLEET.STATIONS),
    },
    recipe: {
      type: 'string',
      title: 'Recipe',
      description: 'The recipe the station runs, such as RCP-EDGE-A',
      'x-lt-section': SECTION_STATION,
      'x-lt-showIf': showFor(FLEET.STATIONS),
    },
  },
} as const;
