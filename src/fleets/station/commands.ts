import type { FleetCommands } from '../../types/fleet-commands';
import { MESSAGE, PROCESSING_MODE } from '../spec/protocol';

/** What a station is sent: the job that answers a carrier's entry scan. */
export const STATION_COMMANDS: FleetCommands = {
  controls: [],
  own: [
    {
      op: MESSAGE.PROCESS_JOB_CREATE,
      does: 'The job for a carrier the station scanned in: PROCESS with the recipe and its files, or BYPASS to pass the carrier on untouched. '
        + 'The station acknowledges it, then reports the start, the end and the exit.',
      args: {
        process_job_id: { type: 'string', title: 'Job', description: 'The id the station reports the job under.', examples: ['pj-T-8310-3-edging'] },
        process_type: { type: 'string', title: 'Process', examples: ['trimming'] },
        processing_mode: { type: 'string', title: 'Mode', enum: [PROCESSING_MODE.PROCESS, PROCESSING_MODE.BYPASS], default: PROCESSING_MODE.PROCESS },
        recipe: { type: 'object', title: 'Recipe', description: 'recipe_id, recipe_version, artifacts and process_parameters.' },
        units: { type: 'array', title: 'Units', description: 'product_id, work_order_id, carrier_id and nest_id per product.', items: { type: 'object' } },
      },
      required: ['process_job_id', 'process_type', 'processing_mode', 'recipe', 'units'],
    },
  ],
};
