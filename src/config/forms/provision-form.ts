import { PRINTER_DEFAULTS } from '../../floor/machine-request';
import { FLEET, LINE_DEFAULT, type FleetId } from '../../modules/constants';

const SECTION_MACHINE = 'The machine';
const SECTION_PRINTER = 'The printer';
const SECTION_STATION = 'The station';

const showFor = (fleetId: FleetId) => `input.fleetId=${fleetId}`;
/** Every station fleet: neither printers nor the gantry. */
const SHOW_FOR_STATION = [`input.fleetId!=${FLEET.PRINTER}`, `input.fleetId!=${FLEET.GANTRY}`];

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
    '| printer | A frame printer | Its twin asks the gantry for a blank plate, then offers the printer to orders |',
    '| gantry | The plate gantry | Its twin waits for the next printer to serve |',
    '| mounter, edger, inspector | A station | Its twin runs and takes plates as they arrive |',
    '',
    'The machine id is the name the machine uses on MQTT. The serial number is what its label and its scans read.',
  ].join('\n'),
  'x-lt-order': ['fleetId', 'machineId', 'serialNumber', 'description', 'lineId', 'position', 'model', 'filament', 'recipe'],
  required: ['fleetId', 'machineId', 'position', 'recipe'],
  properties: {
    fleetId: {
      type: 'string',
      title: 'Fleet',
      description: 'The kind of machine',
      'x-lt-options': [
        { value: FLEET.PRINTER, label: 'Printer' },
        { value: FLEET.GANTRY, label: 'Gantry' },
        { value: FLEET.MOUNTER, label: 'Mounter' },
        { value: FLEET.EDGER, label: 'Edger' },
        { value: FLEET.INSPECTOR, label: 'Inspector' },
      ],
      default: FLEET.PRINTER,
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
    lineId: {
      type: 'string',
      title: 'Line',
      description: 'The production line it serves',
      default: LINE_DEFAULT,
      pattern: '^[a-z0-9]+(-[a-z0-9]+)*$',
      'x-lt-pattern-error': 'Lowercase letters, digits and dashes',
      'x-lt-section': SECTION_MACHINE,
    },
    position: {
      type: 'integer',
      title: 'Position',
      description: 'Its place in the printer row, counted from 1; the gantry travels by it',
      minimum: 1,
      'x-lt-section': SECTION_PRINTER,
      'x-lt-showIf': showFor(FLEET.PRINTER),
    },
    model: {
      type: 'string',
      title: 'Model',
      description: 'Orders ask for a printer by model',
      default: PRINTER_DEFAULTS.model,
      'x-lt-section': SECTION_PRINTER,
      'x-lt-showIf': showFor(FLEET.PRINTER),
    },
    filament: {
      type: 'string',
      title: 'Filament',
      description: 'The material loaded',
      enum: ['PLA', 'PETG'],
      default: PRINTER_DEFAULTS.filament,
      'x-lt-section': SECTION_PRINTER,
      'x-lt-showIf': showFor(FLEET.PRINTER),
    },
    recipe: {
      type: 'string',
      title: 'Recipe',
      description: 'The recipe the station runs, such as REC-EDGE-STD',
      'x-lt-section': SECTION_STATION,
      'x-lt-showIf': SHOW_FOR_STATION,
    },
  },
} as const;
