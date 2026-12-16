import { ADDONS } from '../../knowledge';
import { LINE } from '../../modules/manual-line';
import {
  ANY, AREA, CREW, FLAVORS, ON_PAUSE, PACE, ROUTE, STATION_PROCESSES, TRIAL_LIMITS, faultsOf,
  type Area, type Fault, type Flavor,
} from '../../trials';

const SECTION = {
  TRIAL: 'The trial',
  PRINTERS: 'Printers',
  GANTRY: 'Gantry',
  STATIONS: 'Stations',
  PACKAGING: 'Final inspection',
  MANUAL: 'Manual line',
} as const;

const AREA_SECTION: Record<Area, string> = {
  [AREA.PRINTER]: SECTION.PRINTERS,
  [AREA.GANTRY]: SECTION.GANTRY,
  [AREA.STATION]: SECTION.STATIONS,
  [AREA.PACKAGING]: SECTION.PACKAGING,
  [AREA.MANUAL]: SECTION.MANUAL,
};

/** Shown for the flavors that open this area: every other flavor is ruled out, since showIf conditions all hold together. */
const showFor = (area: Area) => FLAVORS.filter((flavor) => !flavor.areas.includes(area)).map((flavor) => `input.flavor!=${flavor.name}`);

const rate = (area: Area, what: string) => ({
  type: 'integer',
  title: 'Rate (%)',
  description: `Percent of tries ${what}; the flavor's rate when empty`,
  minimum: 0,
  maximum: 100,
  'x-lt-section': AREA_SECTION[area],
  'x-lt-showIf': showFor(area),
});

const kind = (area: Area, title: string) => ({
  type: 'string',
  title,
  description: 'One kind, or any kind chosen per strike',
  'x-lt-options': [{ value: ANY, label: 'Any kind' }, ...faultsOf(area).map((fault) => ({ value: fault.id, label: fault.label }))],
  'x-lt-section': AREA_SECTION[area],
  'x-lt-showIf': showFor(area),
});

/** The area's faults as a table: what each means on the floor and what brings the unit back. */
function faultTable(area: Area): string {
  const row = (fault: Fault) => `| **${fault.label}** | ${fault.impact} | ${fault.recovery} |`;
  return ['| Fault | What it means | Recovery |', '|---|---|---|', ...faultsOf(area).map(row)].join('\n');
}

const notes = (area: Area) => ({
  type: 'string',
  readOnly: true,
  'x-lt-widget': 'markdown',
  default: faultTable(area),
  'x-lt-span': 2,
  'x-lt-section': AREA_SECTION[area],
  'x-lt-showIf': showFor(area),
});

/** One markdown block per flavor, shown while it is picked. */
const flavorNote = (flavor: Flavor) => ({
  type: 'string',
  readOnly: true,
  'x-lt-widget': 'markdown',
  default: `**${flavor.label}.** ${flavor.summary}`,
  'x-lt-span': 2,
  'x-lt-section': SECTION.TRIAL,
  'x-lt-showIf': `input.flavor=${flavor.name}`,
});

const flavorNotes = Object.fromEntries(FLAVORS.map((flavor) => [`about_${flavor.name.replace(/-/g, '_')}`, flavorNote(flavor)]));

const options = (values: Record<string, string>) => Object.entries(values).map(([value, label]) => ({ value, label }));

/** The Floor Trial form. Only the flavor is required: it fills in every setting left empty. */
export const FLOOR_TRIAL_INPUT_SCHEMA = {
  type: 'object',
  'x-lt-layout': 'two-column',
  'x-lt-help': [
    '## Run a floor trial',
    '',
    'A **{{input.flavor}}** trial of **{{input.units}}** units.',
    '',
    'The trial starts a sales order on the mock floor and programs what each machine and each person gets wrong.',
    'The mock machines read the program and send the matching messages themselves.',
    'The crew brokers answer packaging, reviewing and servicing for the trial, and every manual station, after waiting their turn.',
    'A trial on the manual line makes its sales order as one set in one bag.',
    '',
    'Every fault strikes only on a unit\'s first tries and a plate\'s first visit to a station, so every unit reaches the bag.',
    'The trial returns each unit\'s path through the floor. A **seed** replays the same trial.',
    '',
    '| Flavor | What it tries |',
    '|---|---|',
    ...FLAVORS.map((flavor) => `| ${flavor.label} | ${flavor.summary} |`),
  ].join('\n'),
  'x-lt-order': [
    'flavor', ...Object.keys(flavorNotes), 'line', 'addons', 'units', 'crew', 'pace', 'faultAttempts', 'seed', 'deadlineMinutes',
    'printerRate', 'printerKind', 'printerOnPause', 'printerNotes',
    'gantryRate', 'gantryKind', 'gantryNotes',
    'stationRate', 'stationKind', 'stationAt', 'stationRoute', 'stationNotes',
    'packagingRate', 'packagingKind', 'packagingNotes',
    'manualRate', 'manualKind', 'manualNotes',
  ],
  required: ['flavor'],
  properties: {
    flavor: {
      type: 'string',
      title: 'Flavor',
      description: 'What the trial tries; it fills in every setting left empty',
      'x-lt-options': FLAVORS.map((flavor) => ({ value: flavor.name, label: flavor.label })),
      default: FLAVORS[0].name,
      'x-lt-section': SECTION.TRIAL,
    },
    ...flavorNotes,
    line: {
      type: 'string',
      title: 'Line',
      description: "The line that makes the trial's sales order; the flavor's line when empty",
      'x-lt-options': options({ [LINE.AUTOMATED]: 'Automated (line-01)', [LINE.MANUAL]: 'Manual (line-02)' }),
      'x-lt-section': SECTION.TRIAL,
    },
    addons: {
      type: 'array',
      title: 'Add-ons',
      description: "The add-ons the trial's first order carries; the flavor's when empty",
      items: { type: 'string' },
      'x-lt-widget': 'pills',
      'x-lt-options': ADDONS.data.items.map(({ id, label }) => ({ value: id, label })),
      'x-lt-section': SECTION.TRIAL,
    },
    units: { type: 'integer', title: 'Units', description: `1 to ${TRIAL_LIMITS.MAX_UNITS}, one printer each`, minimum: 1, maximum: TRIAL_LIMITS.MAX_UNITS, default: 3, 'x-lt-section': SECTION.TRIAL },
    crew: {
      type: 'string',
      title: 'Crew',
      description: 'Who packs, reviews and services for the trial',
      'x-lt-options': options({ [CREW.AUTO]: 'The crew brokers', [CREW.PEOPLE]: 'People at the dashboard' }),
      default: CREW.AUTO,
      'x-lt-section': SECTION.TRIAL,
    },
    pace: {
      type: 'string',
      title: 'Pace',
      description: 'Trial timings (10 s prints, a 3 s conveyor ride, a 3 s crew) or the floor\'s own',
      'x-lt-options': options({ [PACE.FAST]: 'Fast', [PACE.FLOOR]: 'The floor\'s own' }),
      default: PACE.FAST,
      'x-lt-section': SECTION.TRIAL,
    },
    faultAttempts: {
      type: 'integer',
      title: 'Faulted tries',
      description: 'How many of a unit\'s tries at an area a fault may strike',
      minimum: 1,
      maximum: TRIAL_LIMITS.MAX_FAULT_ATTEMPTS,
      default: 1,
      'x-lt-section': SECTION.TRIAL,
    },
    seed: { type: 'integer', title: 'Seed', description: 'Replays a trial; a new one when empty', minimum: 0, 'x-lt-section': SECTION.TRIAL },
    deadlineMinutes: { type: 'integer', title: 'Deadline (minutes)', description: 'How long the trial waits for its bag; 60 when empty', minimum: 5, 'x-lt-section': SECTION.TRIAL },
    printerRate: rate(AREA.PRINTER, 'a print meets a fault'),
    printerKind: kind(AREA.PRINTER, 'Printer fault'),
    printerOnPause: {
      type: 'string',
      title: 'A paused print',
      description: 'What the servicing crew decides',
      'x-lt-options': options({ [ON_PAUSE.RESUME]: 'Resume it', [ON_PAUSE.LOST]: 'Call it lost and print again' }),
      'x-lt-section': SECTION.PRINTERS,
      'x-lt-showIf': showFor(AREA.PRINTER),
    },
    printerNotes: notes(AREA.PRINTER),
    gantryRate: rate(AREA.GANTRY, 'a harvest goes wrong'),
    gantryKind: kind(AREA.GANTRY, 'Gantry fault'),
    gantryNotes: notes(AREA.GANTRY),
    stationRate: rate(AREA.STATION, 'a station visit goes wrong'),
    stationKind: kind(AREA.STATION, 'Station fault'),
    stationAt: {
      type: 'string',
      title: 'At',
      description: 'The station the faults strike at',
      'x-lt-options': [{ value: ANY, label: 'Any station' }, ...STATION_PROCESSES.map((process) => ({ value: process, label: process[0].toUpperCase() + process.slice(1) }))],
      'x-lt-section': SECTION.STATIONS,
      'x-lt-showIf': showFor(AREA.STATION),
    },
    stationRoute: {
      type: 'string',
      title: 'The reviewer sends it',
      description: 'Where a unit a station stopped goes next',
      'x-lt-options': options({ [ROUTE.BACK_ONE]: 'Back one station', [ROUTE.REDO]: 'Back to the same station', [ROUTE.REPRINT]: 'To print again' }),
      'x-lt-section': SECTION.STATIONS,
      'x-lt-showIf': showFor(AREA.STATION),
    },
    stationNotes: notes(AREA.STATION),
    packagingRate: rate(AREA.PACKAGING, 'the packer turns a unit back'),
    packagingKind: kind(AREA.PACKAGING, 'Reason'),
    packagingNotes: notes(AREA.PACKAGING),
    manualRate: rate(AREA.MANUAL, 'a harvest or quality inspection goes wrong'),
    manualKind: kind(AREA.MANUAL, 'Manual line fault'),
    manualNotes: notes(AREA.MANUAL),
  },
};

const SHARED_SETTINGS = [
  'printerRate', 'printerKind', 'gantryRate', 'gantryKind', 'stationRate', 'stationKind', 'stationAt', 'stationRoute', 'packagingRate', 'packagingKind',
] as const;

/** A trial field without its flavor condition: the suite runs every flavor. */
function alwaysShown(field: Record<string, unknown>): Record<string, unknown> {
  const { 'x-lt-showIf': _shown, ...rest } = field;
  return rest;
}

/** The Floor Trial Suite form: the flavors to run, and settings every trial shares. */
export const FLOOR_TRIAL_SUITE_INPUT_SCHEMA = {
  type: 'object',
  'x-lt-help': [
    '## Run the trials',
    '',
    'Each flavor runs as its own trial, one after another, with the settings below on top.',
    'For example, **Custom** with printers at 50% and final inspection at 25%.',
    'The suite has shipped when every trial has shipped.',
  ].join('\n'),
  'x-lt-order': ['flavors', 'units', 'crew', 'pace', 'faultAttempts', ...SHARED_SETTINGS],
  properties: {
    flavors: {
      type: 'array',
      title: 'Flavors',
      description: 'Every flavor when empty',
      items: { type: 'string' },
      'x-lt-options': FLAVORS.map((flavor) => ({ value: flavor.name, label: flavor.label })),
    },
    units: FLOOR_TRIAL_INPUT_SCHEMA.properties.units,
    crew: FLOOR_TRIAL_INPUT_SCHEMA.properties.crew,
    pace: FLOOR_TRIAL_INPUT_SCHEMA.properties.pace,
    faultAttempts: FLOOR_TRIAL_INPUT_SCHEMA.properties.faultAttempts,
    ...Object.fromEntries(SHARED_SETTINGS.map((key) => [key, alwaysShown(FLOOR_TRIAL_INPUT_SCHEMA.properties[key])])),
  },
};
