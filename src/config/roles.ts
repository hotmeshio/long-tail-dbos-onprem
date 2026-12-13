import { Machines, type LTRoleConfig } from '@hotmeshio/long-tail';

import { LINE_ROUTE } from '../floor/line-route';
import { FLEET, OUTCOME, PRINT_ABOARD, ROLE } from '../modules/constants';
import { SETTINGS_OF_FLEET, serviceSettingFields } from './machine-settings';

const ENTITY = { FACET: 'serialNumber', BY_SUBTYPE: 'subtype', BY_ROLE: 'role' } as const;
const UNIT = { entity_facet: 'unitId', entity_state_source: ENTITY.BY_ROLE } as const;

/** One step of the floor sequence on the Pace Board: its prior step and its targets. */
const step = (after: string | null, slaMinutes: number, perHour: number, workers = 1) => ({
  ops_visible: true,
  ...(after ? { parent_role: after } : {}),
  sla_minutes: slaMinutes,
  target_per_hour: perHour,
  worker_count: workers,
  priority_threshold_minutes: slaMinutes,
});

const OUTCOMES = [
  { value: OUTCOME.DONE, label: 'Done' },
  { value: OUTCOME.FAILED, label: 'Failed' },
];

/** What closes a unit's need at a station or a printer: a machine sends it, and a person may. */
export const NEED_FORM = {
  title: 'Close this step',
  required: ['outcome'],
  'x-lt-order': ['unitId', 'carrierId', 'outcome', 'reason'],
  properties: {
    unitId: { type: 'string', title: 'Unit', readOnly: true },
    carrierId: { type: 'string', title: 'Plate' },
    outcome: { type: 'string', title: 'Outcome', 'x-lt-options': OUTCOMES },
    reason: { type: 'string', title: 'Reason' },
  },
};

export const NEED_LIST = {
  'x-lt-layout': 'facet-table',
  'x-lt-columns': [
    { label: 'Unit', value: '{{metadata.unitId}}', priority: 1 },
    { label: 'Sales order', value: '{{metadata.salesOrderId}}', priority: 2 },
    { label: 'Plate', value: '{{metadata.carrierId}}', priority: 1 },
    { label: 'Attempt', value: '{{metadata.attempt}}', priority: 2 },
    { label: 'Machine', value: '{{metadata.serialNumber}}', priority: 1 },
    { label: 'Held by', value: '{{escalation.assigned_to}}', format: 'user', priority: 2 },
    { label: 'Waiting', value: '{{escalation.created_at}}', format: 'age' },
  ],
};

/** What a person decides for a unit that stopped. Every unit is finished, so a scrapped unit is printed again. */
export const REVIEW_FORM = {
  title: 'Decide the next step',
  required: ['next'],
  'x-lt-order': ['unitId', 'stoppedAt', 'reason', 'next', 'note'],
  properties: {
    unitId: { type: 'string', title: 'Unit', readOnly: true },
    stoppedAt: { type: 'string', title: 'Stopped at', readOnly: true },
    reason: { type: 'string', title: 'Reason', readOnly: true },
    next: {
      type: 'string',
      title: 'Next step',
      description: 'For a station, submit, then set the plate on the conveyor.',
      'x-lt-options': `lookup.${LINE_ROUTE.as}.steps`,
    },
    note: { type: 'string', format: 'textarea', title: 'Note' },
  },
};

/** What the gantry sends when it finishes a stop, and what a person signs when they do it by hand. */
export const STOP_FORM = {
  title: 'Close this stop',
  'x-lt-order': ['serialNumber', 'position', 'outcome', 'carrierId'],
  properties: {
    serialNumber: { type: 'string', title: 'Printer', readOnly: true },
    position: { type: 'integer', title: 'Position', readOnly: true },
    outcome: { type: 'string', title: 'Outcome', 'x-lt-options': OUTCOMES },
    carrierId: { type: 'string', title: 'Plate now on the bed', description: 'Scan the blank plate you set on the printer' },
  },
};

export const STOP_LIST = {
  'x-lt-layout': 'facet-table',
  'x-lt-columns': [
    { label: 'Printer', value: '{{metadata.serialNumber}}', priority: 1 },
    { label: 'Position', value: '{{metadata.position}}', priority: 1 },
    { label: 'Plate', value: '{{metadata.carrierId}}', priority: 2 },
    { label: 'Held by', value: '{{escalation.assigned_to}}', format: 'user', priority: 2 },
    { label: 'Waiting', value: '{{escalation.created_at}}', format: 'age' },
  ],
};

const SETTINGS_SECTION = 'Its settings now';
const SETTINGS_HELP = 'Its line, cell and settings are filled in as they stand. Change any that changed while it was serviced, such as a move to another line or a new filament; the printer offers itself with them from now on.';

/** What a person signs when a printer is serviced: what is aboard, and its settings as they are now. */
export const SERVICE_FORM = {
  title: 'Sign the machine back',
  'x-lt-help': SETTINGS_HELP,
  'x-lt-order': ['serialNumber', 'print', 'carrierId', 'note', ...SETTINGS_OF_FLEET[FLEET.PRINTER]],
  properties: {
    serialNumber: { type: 'string', title: 'Machine', readOnly: true },
    print: {
      type: 'string',
      title: 'The print aboard',
      description: 'The printer paused its print with an error. Moving it to another line gives the print up',
      'x-lt-showIf': 'metadata.printAboard',
      'x-lt-options': [
        { value: PRINT_ABOARD.RESUME, label: 'Resume the print' },
        { value: PRINT_ABOARD.LOST, label: 'The print cannot be saved' },
      ],
    },
    carrierId: { type: 'string', title: 'Plate on the bed', description: 'Leave empty when the bed is bare' },
    note: { type: 'string', format: 'textarea', title: 'Note' },
    ...serviceSettingFields(FLEET.PRINTER, SETTINGS_SECTION),
  },
};

/** What a person signs when the gantry is serviced, with its settings as they are now. */
export const GANTRY_SERVICE_FORM = {
  title: 'Sign the gantry back',
  'x-lt-help': 'Its line, cell and plate type are filled in as they stand. Change any that changed while it was serviced; printers wait for it until it is signed back.',
  'x-lt-order': ['serialNumber', 'note', ...SETTINGS_OF_FLEET[FLEET.GANTRY]],
  properties: {
    serialNumber: { type: 'string', title: 'Machine', readOnly: true },
    note: { type: 'string', format: 'textarea', title: 'What was done' },
    ...serviceSettingFields(FLEET.GANTRY, SETTINGS_SECTION),
  },
};

/** What a person signs when a stopped station is serviced. */
export const STATION_SERVICE_FORM = {
  title: 'Sign the station back',
  'x-lt-help': '**{{metadata.machineId}}** stopped on **{{metadata.code}}**. The plate it held went to the reviewer. Plates wait on the conveyor until the station is signed back. Its line and cell are filled in as they stand.',
  'x-lt-order': ['serialNumber', 'note', ...SETTINGS_OF_FLEET[FLEET.MOUNTER]],
  properties: {
    serialNumber: { type: 'string', title: 'Station', readOnly: true },
    note: { type: 'string', format: 'textarea', title: 'What was done' },
    ...serviceSettingFields(FLEET.MOUNTER, SETTINGS_SECTION),
  },
};

export const MACHINE_LIST = {
  'x-lt-layout': 'facet-table',
  'x-lt-columns': [
    { label: 'Machine', value: '{{metadata.serialNumber}}', priority: 1 },
    { label: 'State', value: '{{escalation.subtype}}', priority: 1 },
    { label: 'Unit', value: '{{metadata.unitId}}', priority: 2 },
    { label: 'Plate', value: '{{metadata.carrierId}}', priority: 2 },
    { label: 'Since', value: '{{escalation.created_at}}', format: 'age' },
  ],
};

/** Why final inspection turns a unit back. */
const REJECT_REASONS = [
  { value: 'cosmetic', label: 'Cosmetic defect' },
  { value: 'fit', label: 'Lens fit' },
  { value: 'prescription', label: 'Prescription out of tolerance' },
  { value: 'damaged', label: 'Damaged' },
];

/** Final inspection's form: an accepted unit is scanned into its bag; this form sends a unit to the reviewer. */
export const PACKAGING_FORM = {
  title: 'Reject this unit',
  required: ['outcome', 'reason', 'returnTo'],
  'x-lt-order': ['unitId', 'salesOrderId', 'outcome', 'reason', 'returnTo', 'note'],
  'x-lt-help': 'Accepted units go in the bag: scan the unit, then the bag **{{metadata.salesOrderId}}**. Reject a unit here: the reviewer decides where it goes, starting from the step you suggest.',
  properties: {
    unitId: { type: 'string', title: 'Unit', readOnly: true },
    salesOrderId: { type: 'string', title: 'Sales order', readOnly: true },
    outcome: { type: 'string', title: 'Outcome', default: OUTCOME.REJECTED, 'x-lt-options': [{ value: OUTCOME.REJECTED, label: 'Reject' }] },
    reason: { type: 'string', title: 'Reason', 'x-lt-options': REJECT_REASONS },
    returnTo: {
      type: 'string',
      title: 'Suggest a step',
      'x-lt-showIf': `resolver.outcome=${OUTCOME.REJECTED}`,
      'x-lt-options': `lookup.${LINE_ROUTE.as}.returns`,
    },
    note: { type: 'string', format: 'textarea', title: 'Note' },
  },
};

export const PACKAGING_LIST = {
  'x-lt-layout': 'facet-table',
  'x-lt-columns': [
    { label: 'Unit', value: '{{metadata.unitId}}', priority: 1 },
    { label: 'Bag', value: '{{metadata.salesOrderId}}', priority: 1 },
    { label: 'Attempt', value: '{{metadata.attempt}}', priority: 2 },
    { label: 'Waiting', value: '{{escalation.created_at}}', format: 'age' },
  ],
};

/** A sales order's bag: the units already in it, against the units still at final inspection. */
export const COLLATING_FORM = {
  title: 'Close this bag',
  'x-lt-submit-guard': { roster: 'units', message: '{{count}} units are still at final inspection' },
  'x-lt-order': ['salesOrderId', 'units'],
  properties: {
    salesOrderId: { type: 'string', title: 'Sales order', readOnly: true },
    units: {
      type: 'string',
      readOnly: true,
      title: 'Units for this bag',
      'x-lt-widget': 'roster',
      'x-lt-roster': {
        expected: { query: { roles: [ROLE.PACKAGING], facets: { salesOrderId: '{{metadata.salesOrderId}}' } } },
        key: '{{metadata.unitId}}',
        in: ['items'],
      },
      'x-lt-columns': [{ label: 'Unit', value: '{{metadata.unitId}}' }],
    },
  },
};

export const COLLATING_LIST = {
  'x-lt-layout': 'facet-table',
  'x-lt-columns': [
    { label: 'Sales order', value: '{{metadata.salesOrderId}}', priority: 1 },
    { label: 'Units in the bag', value: '{{metadata.accumulate_count}} of {{metadata.accumulate_max}}', priority: 1 },
    { label: 'Opened', value: '{{escalation.created_at}}', format: 'age' },
  ],
};

export const PRIORITIZING_LIST = {
  'x-lt-layout': 'facet-table',
  'x-lt-columns': [
    { label: 'For', value: '{{metadata.ownerId}}', priority: 1 },
    { label: 'Printers', value: '{{metadata.printers}}', priority: 1 },
    { label: 'Profile', value: '{{metadata.printerModel}} {{metadata.filament}} {{metadata.nozzle}}', priority: 2 },
    { label: 'Line', value: '{{metadata.line}}', priority: 2 },
    { label: 'Reprint', value: '{{metadata.reprint}}', priority: 2 },
    { label: 'Waiting', value: '{{escalation.created_at}}', format: 'age' },
  ],
};

const waiting = (label: string, role: string) => ({
  label,
  url: `/escalations/available?role=${role}&view=table&layout=compact`,
  badge: true,
});

const MACHINE = { entity_facet: ENTITY.FACET, entity_state_source: ENTITY.BY_SUBTYPE } as const;
/** Cancel is the way to the reviewer: the unit's workflow wakes and asks a reviewer for the next step. */
const TO_REVIEWER = { properties: { on_cancel: 'The unit goes to the reviewer, who decides its next step.' } };
const NEED = { form_schema: NEED_FORM, list_schema: NEED_LIST, ...UNIT, ...TO_REVIEWER } as const;

/** The machines' own roles: each twin's current state, and what is sent to the machine. */
const machineRoles: LTRoleConfig[] = [
  { role: ROLE.PRINTER, title: 'Printer', form_schema: Machines.HANDOFF_FORM_SCHEMA, list_schema: MACHINE_LIST, ...MACHINE },
  { role: ROLE.GANTRY, title: 'Gantry', form_schema: Machines.HANDOFF_FORM_SCHEMA, list_schema: MACHINE_LIST, ...MACHINE },
  { role: ROLE.STATION, title: 'Station', form_schema: Machines.HANDOFF_FORM_SCHEMA, list_schema: MACHINE_LIST, ...MACHINE },
];

/** What a unit needs, one queue per step. Prioritizing reserves printers for sales orders and reprints. */
const orderRoles: LTRoleConfig[] = [
  { role: ROLE.PRIORITIZING, title: 'Prioritizing', list_schema: PRIORITIZING_LIST, entity_facet: 'ownerId', entity_state_source: ENTITY.BY_ROLE, ...step(null, 30, 12) },
  { role: ROLE.PRINTING, title: 'Printing', ...NEED, ops_home_default: true, ...step(ROLE.PRIORITIZING, 45, 4, 3) },
  { role: ROLE.MOUNTING, title: 'Mounting', ...NEED, ...step(ROLE.HARVESTING, 10, 30) },
  { role: ROLE.EDGING, title: 'Edging', ...NEED, ...step(ROLE.MOUNTING, 10, 30) },
  { role: ROLE.INSPECTING, title: 'Inspecting', ...NEED, ...step(ROLE.EDGING, 10, 30) },
  {
    role: ROLE.REVIEWER,
    title: 'Reviewing',
    form_schema: REVIEW_FORM,
    enforce_schema: true,
    ...UNIT,
    ...step(ROLE.COLLATING, 30, 6),
    portals: [
      {
        key: 'floor',
        label: 'The floor',
        counts: [{ label: 'Decisions', url: `/escalations/available?role=${ROLE.REVIEWER}`, blurb: 'Units that stopped' }],
        rows: [
          [waiting('Waiting for printers', ROLE.PRIORITIZING), waiting('Waiting to print', ROLE.PRINTING)],
          [waiting('Waiting at mounting', ROLE.MOUNTING), waiting('Waiting at edging', ROLE.EDGING)],
          [waiting('Waiting at inspecting', ROLE.INSPECTING), waiting('Waiting at final inspection', ROLE.PACKAGING)],
        ],
      },
    ],
  },
];

/** What a printer or the gantry needs. */
const cellRoles: LTRoleConfig[] = [
  { role: ROLE.PLATING, title: 'Plating', form_schema: STOP_FORM, list_schema: STOP_LIST, entity_facet: ENTITY.FACET, entity_state_source: ENTITY.BY_ROLE },
  {
    role: ROLE.HARVESTING, title: 'Harvesting', form_schema: STOP_FORM, list_schema: STOP_LIST, entity_facet: ENTITY.FACET, entity_state_source: ENTITY.BY_ROLE, ...step(ROLE.PRINTING, 10, 12),
    properties: { on_cancel: 'The unit aboard goes to the reviewer and the printer to print servicing. With no unit aboard, the printer leaves the floor.' },
  },
  { role: ROLE.PRINT_SERVICING, title: 'Print servicing', form_schema: SERVICE_FORM, entity_facet: ENTITY.FACET, entity_state_source: ENTITY.BY_ROLE },
  { role: ROLE.GANTRY_SERVICING, title: 'Gantry servicing', form_schema: GANTRY_SERVICE_FORM, entity_facet: ENTITY.FACET, entity_state_source: ENTITY.BY_ROLE },
  { role: ROLE.STATION_SERVICING, title: 'Station servicing', form_schema: STATION_SERVICE_FORM, entity_facet: ENTITY.FACET, entity_state_source: ENTITY.BY_ROLE },
];

const packRoles: LTRoleConfig[] = [
  {
    role: ROLE.PACKAGING,
    title: 'Packaging',
    form_schema: PACKAGING_FORM,
    list_schema: PACKAGING_LIST,
    enforce_schema: true,
    ...UNIT,
    ...step(ROLE.INSPECTING, 30, 20),
  },
  {
    role: ROLE.COLLATING,
    title: 'Collating',
    form_schema: COLLATING_FORM,
    list_schema: COLLATING_LIST,
    entity_facet: 'salesOrderId',
    entity_state_source: ENTITY.BY_ROLE,
    ...step(ROLE.PACKAGING, 120, 4),
    properties: { badge_grant: { ttl_seconds: 600, max_uses: 0 } },
  },
  { role: ROLE.SHIFT_LEAD, title: 'Shift leads' },
];

export const TRIAL_LIST = {
  'x-lt-layout': 'facet-table',
  'x-lt-columns': [
    { label: 'Trial', value: '{{metadata.salesOrderId}}', priority: 1 },
    { label: 'Flavor', value: '{{metadata.flavor}}', priority: 1 },
    { label: 'Units', value: '{{metadata.unitCount}}', priority: 2 },
    { label: 'Crew', value: '{{metadata.crew}}', priority: 2 },
    { label: 'Seed', value: '{{metadata.seed}}', priority: 2 },
    { label: 'Running', value: '{{escalation.created_at}}', format: 'age' },
  ],
};

/** Trials on the mock floor: each row holds its program until its sales order reports. */
const trialRoles: LTRoleConfig[] = [
  {
    role: ROLE.TRIALS,
    title: 'Trials',
    list_schema: TRIAL_LIST,
    entity_facet: 'salesOrderId',
    entity_state_source: ENTITY.BY_ROLE,
    properties: { on_cancel: 'The trial ends and reports what it saw; its sales order keeps running.' },
  },
];

/** Every queue on the site. Each role owns the form and the list its rows show. */
export const roles: LTRoleConfig[] = [...machineRoles, ...orderRoles, ...cellRoles, ...packRoles, ...trialRoles];

/** The roles a person works. */
export const HUMAN_ROLES: string[] = [
  ROLE.HARVESTING,
  ROLE.PLATING,
  ROLE.PRINT_SERVICING,
  ROLE.GANTRY_SERVICING,
  ROLE.STATION_SERVICING,
  ROLE.REVIEWER,
  ROLE.PACKAGING,
  ROLE.COLLATING,
  ROLE.SHIFT_LEAD,
  ROLE.TRIALS,
];
