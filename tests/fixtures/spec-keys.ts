/** The keys each message carries in the line spec's own examples (Message Definitions v0.9). */

const GENERAL = [
  'message_name', 'schema_version', 'message_id', 'is_retry', 'ts', 'local_ts', 'local_timezone',
  'site_id', 'line_id', 'machine_id', 'publisher_id', 'responding_to_uuid', 'payload', 'metadata', 'user_data',
];
const MACHINE = [...GENERAL, 'station_id', 'operator_id', 'shift_id', 'recipe_id'];

export const SPEC_KEYS: Record<string, string[]> = {
  process_job_create: [...GENERAL, 'command_id', 'process_job_id', 'process_type', 'recipe', 'processing_mode', 'units'],
  event_receipt: [...GENERAL, 'message_ids', 'committed_at'],
  product_entry_scan: [...MACHINE, 'carrier_id', 'scan_data', 'scan_status'],
  process_job_create_ack: [...MACHINE, 'carrier_id', 'result', 'reason_code', 'detail', 'process_job_id'],
  process_start: [...MACHINE, 'carrier_id', 'process_job_id', 'product_id', 'recipe_version'],
  process_end: [
    ...MACHINE, 'carrier_id', 'process_job_id', 'product_id', 'recipe_version', 'execution_status', 'outcome', 'product_state',
    'consumed_lots', 'artifacts', 'fail_reason_code', 'defect_catalog_version', 'start_ts', 'stop_ts', 'duration_sec',
  ],
  product_exit: [...MACHINE, 'carrier_id', 'product_id', 'process_job_id', 'departure_reason', 'destination_station_id'],
  alarm_occurred: [...MACHINE, 'carrier_id', 'alarm_uuid', 'alarm_code', 'alarm_catalog_version', 'severity', 'message', 'active', 'caused_stop'],
  alarm_cleared: [
    ...MACHINE, 'carrier_id', 'alarm_uuid', 'alarm_code', 'alarm_catalog_version', 'severity', 'message', 'active', 'caused_stop',
    'cleared_ts', 'triggered_ts', 'ack_ts', 'downtime_event_id',
  ],
  connection_status: [...MACHINE, 'connection_id', 'communication_state', 'status_reason', 'plc_connection_state'],
};

/** A message's keys, sorted, beside the spec example's. */
export const keysOf = (message: Record<string, unknown>) => Object.keys(message).sort();
export const specKeysOf = (name: string) => [...(SPEC_KEYS[name] ?? [])].sort();
