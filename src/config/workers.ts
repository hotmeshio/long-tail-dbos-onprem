import type { LTStartConfig } from '@hotmeshio/long-tail';

import { TASK_QUEUE, WORKFLOW } from '../modules/constants';
import { PLATE_IN_INPUT_SCHEMA, PLATE_OUT_INPUT_SCHEMA } from './forms/plate-forms';
import { PROVISION_MACHINE_INPUT_SCHEMA } from './forms/provision-form';

const listed = (workflow: string, description: string, invocable = false, inputSchema?: Record<string, unknown>) => ({
  taskQueue: TASK_QUEUE,
  workflow,
  config: { invocable, description, ...(inputSchema ? { envelopeSchema: { data: {}, metadata: {} }, inputSchema } : {}) },
});

/** Every workflow the dashboard lists. `provisionMachine` is the one a person starts. */
export const workers: NonNullable<LTStartConfig['workers']> = [
  listed(WORKFLOW.MAKE_GLASSES, 'Makes one claimed cloud order: parks what it needs at each step (printing, edging, mounting, inspecting), packs, reports the outcome'),
  listed(WORKFLOW.ROLLUP_BIN, 'Keeps one bin open for a destination until it fills, the pickup arrives or a shift lead ships it'),
  listed(WORKFLOW.PROVISION_MACHINE, 'Adds one machine to the site and starts its twin', true, PROVISION_MACHINE_INPUT_SCHEMA),
  listed(WORKFLOW.PRINTER_TWIN, "A printer's twin: one escalation per state, plating to idling to printing to harvesting"),
  listed(WORKFLOW.GANTRY_TWIN, "The gantry's twin: waits for a stop, works it, closes the printer's need"),
  listed(WORKFLOW.STATION_TWIN, "A station's twin: running, servicing or offline; a fatal alarm returns the plate it held"),
  listed(WORKFLOW.PLATE_IN, "A plate arrived at a station: claims the order's parked need and answers with the job", true, PLATE_IN_INPUT_SCHEMA),
  listed(WORKFLOW.PLATE_OUT, "A station finished a plate or let it go: keeps the report on the order's need and closes it with the outcome", true, PLATE_OUT_INPUT_SCHEMA),
  listed(WORKFLOW.PLATE_NOTE, "A station reported progress on a plate it holds: keeps the report on the order's need", true),
];

export const WORKER_QUEUES = [...new Set(workers.map((worker) => worker.taskQueue))];
