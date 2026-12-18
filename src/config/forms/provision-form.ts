import { PRINTER_DEFAULTS } from '../../floor/machine-request';
import { FLEET, type FleetId } from '../../modules/constants';
import { machineSettingFields } from '../machine-settings';

const SECTION_MACHINE = 'The machine';
const SECTION_PRINTER = 'The printer';
const SECTION_STATION = 'The station';

const showFor = (fleetId: FleetId) => `input.fleetId=${fleetId}`;
/** The settings a machine is onboarded with; its servicing forms offer the same. */
const settings = machineSettingFields('input.fleetId', SECTION_MACHINE);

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
    'Its line, cell and settings can change later, when it is signed back from servicing.',
  ].join('\n'),
  'x-lt-order': ['fleetId', 'machineId', 'serialNumber', 'description', 'line', 'cell', 'position', 'model', 'filament', 'nozzle', 'plateType', 'recipe', 'rejectArea'],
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
    ...settings,
    model: {
      type: 'string',
      title: 'Model',
      description: 'Orders ask for a printer by model',
      default: PRINTER_DEFAULTS.model,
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
    rejectArea: {
      type: 'boolean',
      title: 'Reject area',
      description: 'The station can divert a scrapped plate to a reject area of its own',
      default: false,
      'x-lt-section': SECTION_STATION,
      'x-lt-showIf': SHOW_FOR_STATION,
    },
  },
} as const;
