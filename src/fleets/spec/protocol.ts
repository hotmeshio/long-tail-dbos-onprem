/**
 * The line spec's vocabulary: topic directions and channels, message names,
 * and the values its fields take. Message Definitions v0.9, sent as schema 1.0.
 */

export const SCHEMA_VERSION = '1.0';

/** Who sends: the site to a machine, or a machine to the site. A topic level, never a JSON field. */
export const DIRECTION = { TO_MACHINE: 'host-eqp', TO_SITE: 'eqp-host' } as const;
export type Direction = typeof DIRECTION[keyof typeof DIRECTION];

export const SPEC_CHANNEL = { COMMANDS: 'commands', EVENTS: 'events', TELEMETRY: 'telemetry' } as const;

/** The site's name as a publisher. */
export const SITE_PUBLISHER = 'automation_manager';

export const MESSAGE = {
  PROCESS_JOB_CREATE: 'process_job_create',
  EVENT_RECEIPT: 'event_receipt',
  PRODUCT_ENTRY_SCAN: 'product_entry_scan',
  PROCESS_JOB_CREATE_ACK: 'process_job_create_ack',
  PROCESS_START: 'process_start',
  PROCESS_END: 'process_end',
  PRODUCT_EXIT: 'product_exit',
  ALARM_OCCURRED: 'alarm_occurred',
  ALARM_CLEARED: 'alarm_cleared',
  INPUT_MATERIAL_RECEIVED: 'input_material_received',
  INPUT_MATERIAL_REMOVED: 'input_material_removed',
  CONNECTION_STATUS: 'connection_status',
  READY_FOR_WORK: 'ready_for_work',
  PROCESSING_EVENT_OCCURRED: 'processing_event_occurred',
  MACHINE_STATE_CHANGE: 'machine_state_change',
} as const;
export type MessageName = typeof MESSAGE[keyof typeof MESSAGE];

/** The events a machine keeps until the site confirms each with an `event_receipt`. */
export const RECEIPTED: readonly string[] = [
  MESSAGE.PRODUCT_ENTRY_SCAN,
  MESSAGE.PROCESS_START,
  MESSAGE.PROCESS_END,
  MESSAGE.PRODUCT_EXIT,
  MESSAGE.INPUT_MATERIAL_RECEIVED,
  MESSAGE.INPUT_MATERIAL_REMOVED,
  MESSAGE.ALARM_OCCURRED,
  MESSAGE.ALARM_CLEARED,
];

export const SCAN_STATUS = { READ: 'READ', NO_READ: 'NO_READ' } as const;
export const ACK_RESULT = { ACCEPTED: 'ACCEPTED', REJECTED: 'REJECTED' } as const;
export const PROCESSING_MODE = { PROCESS: 'PROCESS', BYPASS: 'BYPASS' } as const;
export const EXECUTION_STATUS = { COMPLETED: 'COMPLETED', FAILED: 'FAILED', ABORTED: 'ABORTED' } as const;
export const PROCESS_OUTCOME = { PASS: 'PASS', FAIL: 'FAIL', PENDING: 'PENDING' } as const;
export const PRODUCT_STATE = { COMPLETE: 'COMPLETE', SCRAPPED: 'SCRAPPED', HOLD: 'HOLD' } as const;
export const DEPARTURE = {
  NORMAL_TRANSFER: 'NORMAL_TRANSFER',
  BYPASS_TRANSFER: 'BYPASS_TRANSFER',
  MANUAL_REMOVAL: 'MANUAL_REMOVAL',
  REJECTED_ENTRY: 'REJECTED_ENTRY',
} as const;
export const SEVERITY = { INFO: 'INFO', WARNING: 'WARNING', CRITICAL: 'CRITICAL' } as const;
export const COMMUNICATION = { ONLINE: 'ONLINE', OFFLINE: 'OFFLINE' } as const;
export const STATUS_REASON = { BIRTH: 'BIRTH', HEARTBEAT: 'HEARTBEAT', GRACEFUL_SHUTDOWN: 'GRACEFUL_SHUTDOWN', LWT: 'LWT' } as const;
export const PLC_CONNECTION = { CONNECTED: 'CONNECTED', DISCONNECTED: 'DISCONNECTED', UNKNOWN: 'UNKNOWN' } as const;
/** Why a machine turns a job down. */
export const REASON_CODE = { RECIPE_UNAVAILABLE: 'RECIPE_UNAVAILABLE', INVALID_PAYLOAD: 'INVALID_PAYLOAD', COMMAND_EXPIRED: 'COMMAND_EXPIRED' } as const;
/** What a machine is doing, as `machine_state_change` says it. */
export const MACHINE_STATE = { IDLE: 'IDLE', EXECUTE: 'EXECUTE', STOPPED: 'STOPPED' } as const;

/** A machine sends `connection_status` at least this often. */
export const HEARTBEAT_SECONDS = 60;
