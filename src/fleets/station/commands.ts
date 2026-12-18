import type { FleetCommands } from '../../types/fleet-commands';
import { ACK_RESULT, MATERIAL_REASON, MESSAGE, PROCESSING_MODE } from '../spec/protocol';

/** What a station is sent: the job that answers a carrier's entry scan, and the answer to a liner scanned into a bay. */
export const STATION_COMMANDS: FleetCommands = {
  controls: [],
  own: [
    {
      op: MESSAGE.PROCESS_JOB_CREATE,
      does: 'The job for a carrier the station scanned in: PROCESS with the recipe and its files, or BYPASS to pass the carrier on untouched. '
        + 'The station acknowledges it, then reports the start, the end and the exit.',
      args: {
        process_job_id: { type: 'string', title: 'Job', description: 'The id the station reports the job under.', examples: ['pj-T-8310-3-trimming'] },
        process_type: { type: 'string', title: 'Process', examples: ['trimming'] },
        processing_mode: { type: 'string', title: 'Mode', enum: [PROCESSING_MODE.PROCESS, PROCESSING_MODE.BYPASS, PROCESSING_MODE.REJECT], default: PROCESSING_MODE.PROCESS },
        recipe: { type: 'object', title: 'Recipe', description: 'recipe_id, recipe_version, artifacts and process_parameters.' },
        units: { type: 'array', title: 'Units', description: 'product_id, work_order_id, carrier_id and nest_id per product.', items: { type: 'object' } },
      },
      required: ['process_job_id', 'process_type', 'processing_mode', 'recipe', 'units'],
    },
    {
      op: MESSAGE.INPUT_MATERIAL_RECEIVED_ACK,
      does: 'The answer to a liner of glue scanned into a bay: ACCEPTED with its batch and how long it stays good, or REJECTED with why. '
        + 'The station dispenses only from an accepted liner.',
      args: {
        responding_to_uuid: { type: 'string', title: 'Load', description: 'The message_id of the input_material_received it answers.' },
        carrier_id: { type: 'string', title: 'Liner', examples: ['L17'] },
        location_id: { type: 'string', title: 'Bay', examples: ['G1'] },
        result: { type: 'string', title: 'Result', enum: [ACK_RESULT.ACCEPTED, ACK_RESULT.REJECTED] },
        reason_code: { type: 'string', title: 'Reason', enum: Object.values(MATERIAL_REASON) },
        material_id: { type: 'string', title: 'Material', examples: ['GLUE'] },
        lot_number: { type: 'string', title: 'Batch', examples: ['B4'] },
        quantity: { type: 'number', title: 'Quantity' },
        unit_of_measure: { type: 'string', title: 'Unit', examples: ['g'] },
        valid_until: { type: 'string', title: 'Good until', description: 'ISO time the batch stops being good.' },
      },
      required: ['responding_to_uuid', 'carrier_id', 'location_id', 'result'],
    },
  ],
};
