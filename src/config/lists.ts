// The list schemas: the columns each queue's rows show.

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

/** Plating and harvesting on the automated line: a printer's stop for the gantry. */
export const STOP_LIST = {
  'x-lt-layout': 'facet-table',
  'x-lt-columns': [
    { label: 'Printer', value: '{{metadata.serialNumber}}', priority: 1 },
    { label: 'Line', value: '{{metadata.line}}', priority: 1 },
    { label: 'Position', value: '{{metadata.position}}', priority: 1 },
    { label: 'Plate', value: '{{metadata.carrierId}}', priority: 2 },
    { label: 'Held by', value: '{{escalation.assigned_to}}', format: 'user', priority: 2 },
    { label: 'Waiting', value: '{{escalation.created_at}}', format: 'age' },
  ],
};

/** Print servicing on either line. */
export const SERVICE_LIST = {
  'x-lt-layout': 'facet-table',
  'x-lt-columns': [
    { label: 'Printer', value: '{{metadata.serialNumber}}', priority: 1 },
    { label: 'Line', value: '{{metadata.line}}', priority: 1 },
    { label: 'Why', value: '{{metadata.code}}', priority: 1 },
    { label: 'Unit', value: '{{metadata.unitId}}', priority: 2 },
    { label: 'Held by', value: '{{escalation.assigned_to}}', format: 'user', priority: 2 },
    { label: 'Waiting', value: '{{escalation.created_at}}', format: 'age' },
  ],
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

export const PACKAGING_LIST = {
  'x-lt-layout': 'facet-table',
  'x-lt-columns': [
    { label: 'Unit', value: '{{metadata.unitId}}', priority: 1 },
    { label: 'Bag', value: '{{metadata.salesOrderId}}', priority: 1 },
    { label: 'Attempt', value: '{{metadata.attempt}}', priority: 2 },
    { label: 'Waiting', value: '{{escalation.created_at}}', format: 'age' },
  ],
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

/** The manual line's harvests: each set ready to walk, oldest first. Start harvesting claims it and opens the walk. */
export const BATCH_HARVEST_LIST = {
  'x-lt-layout': 'facet-table',
  'x-lt-columns': [
    { label: 'Bag', value: '{{metadata.salesOrderId}}', priority: 1 },
    { label: 'Line', value: '{{metadata.line}}', priority: 1 },
    { label: 'Frames', value: '{{metadata.frameCount}}', priority: 1 },
    { label: 'Into', value: '{{metadata.bag}} bag', priority: 2 },
    { label: 'Printers', value: '{{metadata.printers}}', priority: 2 },
    { label: 'Held by', value: '{{escalation.assigned_to}}', format: 'user', priority: 2 },
    { label: 'Waiting', value: '{{escalation.created_at}}', format: 'age' },
  ],
  'x-lt-row-action': { action: 'claim', label: 'Start harvesting', submitOnClaim: true },
};

/** The manual line's printed frames, each on its printer, oldest first. */
export const PRINT_HARVEST_LIST = {
  'x-lt-layout': 'facet-table',
  'x-lt-columns': [
    { label: 'Frame', value: '{{metadata.unitId}}', priority: 1 },
    { label: 'Printer', value: '{{metadata.serialNumber}}', priority: 1 },
    { label: 'Bag', value: '{{metadata.salesOrderId}}', priority: 1 },
    { label: 'Print', value: '{{metadata.attempt}}', priority: 2 },
    { label: 'Line', value: '{{metadata.line}}', priority: 2 },
    { label: 'Held by', value: '{{escalation.assigned_to}}', format: 'user', priority: 2 },
    { label: 'Done since', value: '{{escalation.created_at}}', format: 'age' },
  ],
  'x-lt-row-action': { action: 'claim', label: 'Harvest' },
};

/** The manual line's stations: one row per set, found by its bag. */
export const SET_LIST = {
  'x-lt-layout': 'facet-table',
  'x-lt-columns': [
    { label: 'Bag', value: '{{metadata.salesOrderId}}', priority: 1 },
    { label: 'Line', value: '{{metadata.line}}', priority: 1 },
    { label: 'Frames', value: '{{metadata.unitCount}}', priority: 1 },
    { label: 'Held by', value: '{{escalation.assigned_to}}', format: 'user', priority: 2 },
    { label: 'Waiting', value: '{{escalation.created_at}}', format: 'age' },
  ],
};

/** Manual reviewing: each stopped set, where it stopped and why. */
export const MANUAL_REVIEW_LIST = {
  'x-lt-layout': 'facet-table',
  'x-lt-columns': [
    { label: 'Bag', value: '{{metadata.salesOrderId}}', priority: 1 },
    { label: 'Line', value: '{{metadata.line}}', priority: 1 },
    { label: 'Stopped at', value: '{{metadata.stoppedAt}}', priority: 1 },
    { label: 'Reason', value: '{{metadata.reason}}', priority: 2 },
    { label: 'Waiting', value: '{{escalation.created_at}}', format: 'age' },
  ],
};
