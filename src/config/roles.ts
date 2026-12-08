import { Machines, type LTRoleConfig } from '@hotmeshio/long-tail';

import { ORDER_STEP, OUTCOME, PRINT_ABOARD, ROLE, SHIP_VIA } from '../modules/constants';

const ENTITY = { FACET: 'serialNumber', BY_SUBTYPE: 'subtype', BY_ROLE: 'role' } as const;
const ORDER = { entity_facet: 'orderId', entity_state_source: ENTITY.BY_ROLE } as const;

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

/** What closes an order's need at a station or a printer: a machine sends it, and a person may. */
export const NEED_FORM = {
  title: 'Close this step',
  required: ['outcome'],
  'x-lt-order': ['orderId', 'carrierId', 'outcome', 'reason'],
  properties: {
    orderId: { type: 'string', title: 'Order', readOnly: true },
    carrierId: { type: 'string', title: 'Plate' },
    outcome: { type: 'string', title: 'Outcome', 'x-lt-options': OUTCOMES },
    reason: { type: 'string', title: 'Reason' },
  },
};

export const NEED_LIST = {
  'x-lt-layout': 'facet-table',
  'x-lt-columns': [
    { label: 'Order', value: '{{metadata.orderId}}', priority: 1 },
    { label: 'Plate', value: '{{metadata.carrierId}}', priority: 1 },
    { label: 'Attempt', value: '{{metadata.attempt}}', priority: 2 },
    { label: 'Machine', value: '{{metadata.serialNumber}}', priority: 1 },
    { label: 'Held by', value: '{{escalation.assigned_to}}', format: 'user', priority: 2 },
    { label: 'Waiting', value: '{{escalation.created_at}}', format: 'age' },
  ],
};

/** What a person decides for an order that stopped. */
export const REVIEW_FORM = {
  title: 'Decide the next step',
  required: ['next'],
  'x-lt-order': ['orderId', 'stoppedAt', 'reason', 'next', 'note'],
  properties: {
    orderId: { type: 'string', title: 'Order', readOnly: true },
    stoppedAt: { type: 'string', title: 'Stopped at', readOnly: true },
    reason: { type: 'string', title: 'Reason', readOnly: true },
    next: {
      type: 'string',
      title: 'Next step',
      description: 'For a station, set the plate on the conveyor upstream of it, then submit.',
      'x-lt-options': [
        { value: ORDER_STEP.PRINTING, label: 'Print it again' },
        { value: ORDER_STEP.EDGING, label: 'Edging' },
        { value: ORDER_STEP.MOUNTING, label: 'Mounting' },
        { value: ORDER_STEP.INSPECTING, label: 'Inspecting' },
        { value: ORDER_STEP.PACK, label: 'Pack it' },
        { value: ORDER_STEP.SCRAP, label: 'Scrap it' },
      ],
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

/** What a person signs when a machine is serviced. */
export const SERVICE_FORM = {
  title: 'Sign the machine back',
  'x-lt-order': ['serialNumber', 'print', 'carrierId', 'note'],
  properties: {
    serialNumber: { type: 'string', title: 'Machine', readOnly: true },
    print: {
      type: 'string',
      title: 'The print aboard',
      description: 'The printer paused its print with an error',
      'x-lt-showIf': 'metadata.printAboard',
      'x-lt-options': [
        { value: PRINT_ABOARD.RESUME, label: 'Resume the print' },
        { value: PRINT_ABOARD.LOST, label: 'The print cannot be saved' },
      ],
    },
    carrierId: { type: 'string', title: 'Plate on the bed', description: 'Leave empty when the bed is bare' },
    note: { type: 'string', format: 'textarea', title: 'Note' },
  },
};

export const MACHINE_LIST = {
  'x-lt-layout': 'facet-table',
  'x-lt-columns': [
    { label: 'Machine', value: '{{metadata.serialNumber}}', priority: 1 },
    { label: 'State', value: '{{escalation.subtype}}', priority: 1 },
    { label: 'Order', value: '{{metadata.orderId}}', priority: 2 },
    { label: 'Plate', value: '{{metadata.carrierId}}', priority: 2 },
    { label: 'Since', value: '{{escalation.created_at}}', format: 'age' },
  ],
};

export const BIN_FORM = {
  title: 'Ship this bin now',
  required: ['shipVia'],
  'x-lt-submit-guard': { roster: 'packages', message: '{{count}} packages are still unaccounted for' },
  'x-lt-order': ['binKey', 'destination', 'packages', 'shipVia', 'note'],
  properties: {
    binKey: { type: 'string', title: 'Bin', readOnly: true },
    destination: { type: 'string', title: 'Destination', readOnly: true },
    packages: {
      type: 'string',
      readOnly: true,
      title: 'Boxed orders for this bin',
      'x-lt-widget': 'roster',
      'x-lt-roster': {
        expected: { query: { roles: [ROLE.PACKAGING], facets: { binKey: '{{metadata.binKey}}', binFill: '{{metadata.binFill}}' } } },
        key: '{{metadata.orderId}}',
        in: ['items'],
        flagged: [{ when: 'resolver.outcome=missing', label: 'Missing' }],
      },
      'x-lt-columns': [{ label: 'Order', value: '{{metadata.orderId}}' }],
      'x-lt-actions': [
        {
          label: 'Missing',
          when: 'waiting',
          resolverPayload: { outcome: 'missing' },
          roles: [ROLE.SHIFT_LEAD],
          refuse: "A shift lead's badge is needed to mark a package missing.",
          confirm: 'Mark {{metadata.orderId}} missing?',
        },
      ],
    },
    shipVia: {
      type: 'string',
      title: 'Ship via',
      'x-lt-options': [
        { value: SHIP_VIA.PICKUP, label: 'Scheduled pickup' },
        { value: SHIP_VIA.COURIER, label: 'Courier' },
      ],
    },
    note: { type: 'string', format: 'textarea', title: 'Note' },
  },
};

export const BIN_LIST = {
  'x-lt-layout': 'facet-table',
  'x-lt-columns': [
    { label: 'Bin', value: '{{metadata.binKey}}', priority: 1 },
    { label: 'Destination', value: '{{metadata.destination}}', priority: 2 },
    { label: 'Packages', value: '{{metadata.accumulate_count}} of {{metadata.accumulate_max}}', priority: 2 },
    { label: 'Opened', value: '{{escalation.created_at}}', format: 'age' },
  ],
};

const waiting = (label: string, role: string) => ({
  label,
  url: `/escalations/available?role=${role}&view=table&layout=compact`,
  badge: true,
});

const MACHINE = { entity_facet: ENTITY.FACET, entity_state_source: ENTITY.BY_SUBTYPE } as const;
/** Cancel is the way to the reviewer: the order's workflow wakes and asks a reviewer for the next step. */
const TO_REVIEWER = { properties: { on_cancel: 'The order goes to the reviewer, who decides its next step.' } };
const NEED = { form_schema: NEED_FORM, list_schema: NEED_LIST, ...ORDER, ...TO_REVIEWER } as const;

/** The machines' own roles: each twin's current state, and what is sent to the machine. */
const machineRoles: LTRoleConfig[] = [
  { role: ROLE.PRINTER, title: 'Printers', form_schema: Machines.HANDOFF_FORM_SCHEMA, list_schema: MACHINE_LIST, ...MACHINE },
  { role: ROLE.GANTRY, title: 'Gantry', form_schema: Machines.HANDOFF_FORM_SCHEMA, list_schema: MACHINE_LIST, ...MACHINE },
  { role: ROLE.STATION, title: 'Stations', form_schema: Machines.HANDOFF_FORM_SCHEMA, list_schema: MACHINE_LIST, ...MACHINE },
];

/** What an order needs, one queue per step. */
const orderRoles: LTRoleConfig[] = [
  { role: ROLE.PRINTING, title: 'Printing', ...NEED, ops_home_default: true, ...step(null, 45, 4, 3) },
  { role: ROLE.EDGING, title: 'Edging', ...NEED, ...step(ROLE.HARVESTING, 10, 30) },
  { role: ROLE.MOUNTING, title: 'Mounting', ...NEED, ...step(ROLE.EDGING, 10, 30) },
  { role: ROLE.INSPECTING, title: 'Inspecting', ...NEED, ...step(ROLE.MOUNTING, 10, 30) },
  {
    role: ROLE.REVIEWER,
    title: 'Reviewing',
    form_schema: REVIEW_FORM,
    enforce_schema: true,
    ...ORDER,
    portals: [
      {
        key: 'floor',
        label: 'The floor',
        counts: [{ label: 'Decisions', url: `/escalations/available?role=${ROLE.REVIEWER}`, blurb: 'Orders that stopped' }],
        rows: [
          [waiting('Waiting to print', ROLE.PRINTING), waiting('Waiting at edging', ROLE.EDGING)],
          [waiting('Waiting at mounting', ROLE.MOUNTING), waiting('Waiting at inspecting', ROLE.INSPECTING)],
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
    properties: { on_cancel: 'The order aboard goes to the reviewer and the printer to print servicing. With no order aboard, the printer leaves the floor.' },
  },
  { role: ROLE.PRINT_SERVICING, title: 'Print servicing', form_schema: SERVICE_FORM, entity_facet: ENTITY.FACET, entity_state_source: ENTITY.BY_ROLE },
  { role: ROLE.GANTRY_SERVICING, title: 'Gantry servicing', form_schema: SERVICE_FORM, entity_facet: ENTITY.FACET, entity_state_source: ENTITY.BY_ROLE },
];

const packRoles: LTRoleConfig[] = [
  {
    role: ROLE.BIN,
    title: 'Bins',
    form_schema: BIN_FORM,
    list_schema: BIN_LIST,
    properties: { badge_grant: { ttl_seconds: 600, max_uses: 0 } },
  },
  { role: ROLE.PACKAGING, title: 'Packaging', ...ORDER, ...step(ROLE.INSPECTING, 30, 20) },
  { role: ROLE.SHIFT_LEAD, title: 'Shift leads' },
];

/** Every queue on the site. Each role owns the form and the list its rows show. */
export const roles: LTRoleConfig[] = [...machineRoles, ...orderRoles, ...cellRoles, ...packRoles];

/** The roles a person works. */
export const HUMAN_ROLES: string[] = [
  ROLE.HARVESTING,
  ROLE.PLATING,
  ROLE.PRINT_SERVICING,
  ROLE.GANTRY_SERVICING,
  ROLE.REVIEWER,
  ROLE.BIN,
  ROLE.SHIFT_LEAD,
];
