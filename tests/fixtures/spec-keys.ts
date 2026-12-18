/** The keys each message carries in the line spec's own examples (Message Definitions v0.3.0, schema 1.2). */

const GENERAL = [
  'message_name', 'schema_version', 'message_id', 'ts', 'local_ts', 'local_timezone',
  'site_id', 'line_id', 'machine_id', 'publisher_id', 'responding_to_uuid', 'payload', 'metadata', 'user_data',
];
const MACHINE = [...GENERAL, 'station_id', 'operator_id', 'shift_id', 'recipe_id'];
/** Every message but a receipt counts its resends; every machine event names its carrier. */
const SITE = [...GENERAL, 'retry'];
const EVENT = [...MACHINE, 'retry', 'carrier_id'];

export const SPEC_KEYS: Record<string, string[]> = {
  process_job_create: [...SITE, 'action_id', 'process_job_id', 'process_type', 'recipe', 'processing_mode', 'units'],
  event_receipt: [...GENERAL, 'retry_attempt_no', 'committed_at'],
  product_entry_scan: [...EVENT, 'scan_data', 'scan_status'],
  process_job_create_ack: [...EVENT, 'result', 'reason_code', 'detail', 'process_job_id', 'action_id'],
  // printer_row, printer_column and printer_side: proposed by the simulator's author, not yet in the workbook
  schedule_gantry: [...SITE, 'action_id', 'process_job_id', 'printer_id', 'printer_location', 'printer_row', 'printer_column', 'printer_side', 'action_type', 'plate_type', 'carrier_id', 'allow_swap'],
  schedule_gantry_load: [...SITE, 'action_id', 'process_job_id', 'printer_id', 'printer_location', 'printer_row', 'printer_column', 'printer_side', 'action_type', 'plate_type', 'carrier_id'],
  schedule_gantry_ack: [...EVENT, 'action_id', 'printer_id', 'printer_location', 'result', 'reason_code', 'detail'],
  product_unload: [...EVENT, 'action_id', 'printer_id', 'printer_location', 'process_job_id', 'action_type'],
  /** Our placeholders, pending the final definitions: the placed report that closes a swap or a load, and the gantry's state. */
  product_placed: [
    ...EVENT, 'action_id', 'printer_id', 'printer_location', 'process_job_id', 'action_type', 'unloaded_carrier_id', 'scan_data', 'scan_status', 'result', 'reason_code',
  ],
  request_gantry_state: [...SITE],
  restore_gantry_state: [...SITE, 'nest'],
  gantry_state: [
    ...EVENT, 'state_known', 'mode', 'current_action', 'queued_actions', 'gripper_carrier_id', 'nest_capacity', 'nest', 'magazine_blanks',
  ],
  gantry_auto_start: [...EVENT, 'action_type', 'refill_reason', 'location_id', 'destination_id'],
  gantry_auto_complete: [...EVENT, 'action_type', 'refill_reason', 'location_id', 'destination_id', 'quantity'],
  reject_complete: [...EVENT, 'action_id', 'process_job_id', 'location_id'],
  process_start: [...EVENT, 'process_job_id', 'product_id', 'recipe_version'],
  processing_event_occurred: [
    ...EVENT, 'event_sequence', 'process_job_id', 'product_id', 'work_order_id', 'recipe_version', 'event_code', 'event_catalog_version', 'process_step',
  ],
  process_end: [
    ...EVENT, 'process_job_id', 'product_id', 'recipe_version', 'execution_status', 'outcome',
    'consumed_lots', 'artifacts', 'fail_reason_code', 'defect_catalog_version', 'start_ts', 'stop_ts', 'duration_sec',
  ],
  product_exit: [...EVENT, 'product_id', 'process_job_id', 'departure_reason', 'destination_station_id'],
  ready_for_work: [...EVENT],
  machine_state_change: [
    ...EVENT, 'state_model', 'unit_mode_previous', 'unit_mode_current', 'state_previous', 'state_current', 'safety_state',
    'state_reason_code', 'reason_catalog_version', 'state_start_ts',
  ],
  alarm_occurred: [...EVENT, 'alarm_uuid', 'alarm_code', 'alarm_catalog_version', 'severity', 'message', 'active', 'caused_stop'],
  /** Our position: an alarm that stops an action names it. */
  alarm_occurred_action: [...EVENT, 'action_id', 'alarm_uuid', 'alarm_code', 'alarm_catalog_version', 'severity', 'message', 'active', 'caused_stop'],
  alarm_cleared: [
    ...EVENT, 'alarm_uuid', 'alarm_code', 'alarm_catalog_version', 'severity', 'message', 'active', 'caused_stop',
    'cleared_ts', 'triggered_ts', 'ack_ts', 'downtime_event_id',
  ],
  connection_status: [...MACHINE, 'retry', 'connection_id', 'communication_state', 'status_reason', 'plc_connection_state'],
  /** The glue proposal: a liner scanned into a bay, and the site's answer, which carries the batch. */
  input_material_received: [
    ...EVENT, 'location_id', 'scan_data', 'symbology', 'parser_version', 'material_id', 'lot_number', 'quantity', 'unit_of_measure', 'material_rejected',
  ],
  input_material_received_ack: [
    ...SITE, 'carrier_id', 'location_id', 'result', 'reason_code', 'material_id', 'lot_number', 'quantity', 'unit_of_measure', 'valid_until',
  ],
};

/** A message's keys, sorted, beside the spec example's. */
export const keysOf = (message: Record<string, unknown>) => Object.keys(message).sort();
export const specKeysOf = (name: string) => [...(SPEC_KEYS[name] ?? [])].sort();
