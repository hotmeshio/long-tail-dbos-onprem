import type { LTStartConfig } from '@hotmeshio/long-tail';

import { TASK_QUEUE, WORKFLOW } from '../modules/constants';
import { REGISTER_LINER_INPUT_SCHEMA } from './forms/liner-form';
import { PLATE_IN_INPUT_SCHEMA, PLATE_OUT_INPUT_SCHEMA } from './forms/plate-forms';
import { PROVISION_MACHINE_INPUT_SCHEMA } from './forms/provision-form';
import { FLOOR_TRIAL_INPUT_SCHEMA, FLOOR_TRIAL_SUITE_INPUT_SCHEMA } from './forms/trial-form';

const listed = (workflow: string, description: string, invocable = false, inputSchema?: Record<string, unknown>) => ({
  taskQueue: TASK_QUEUE,
  workflow,
  config: { invocable, description, ...(inputSchema ? { envelopeSchema: { data: {}, metadata: {} }, inputSchema } : {}) },
});

/** Every workflow the dashboard lists. A person starts `provisionMachine`, `registerLiner` and, on the mock floor, the trials. */
export const workers: NonNullable<LTStartConfig['workers']> = [
  listed(WORKFLOW.SALES_ORDER_PIPELINE, 'Makes one claimed cloud sales order on its line (odd numbers automated, even manual): reserves a printer per unit, makes and bags every unit, reports the outcome'),
  listed(WORKFLOW.ORDER_PIPELINE, 'Makes one unit of a sales order: prints on its reserved printer, edges, mounts, inspects, and waits to be scanned into the bag'),
  listed(WORKFLOW.MANUAL_ORDER, "Makes one sales order's frames by hand on the manual line: prints, harvests into one bag, then glues, trims and inspects the set"),
  listed(WORKFLOW.MANUAL_PRINT, 'Prints one frame of a manual set on its reserved printer, printing again when a print fails'),
  listed(WORKFLOW.PROVISION_MACHINE, 'Adds one machine to the site and starts its twin', true, PROVISION_MACHINE_INPUT_SCHEMA),
  listed(WORKFLOW.PRINTER_TWIN, "A printer's twin: one escalation per state, plating to idling to printing to harvesting; a manual line printer skips plating"),
  listed(WORKFLOW.GANTRY_TWIN, "The gantry's twin: waits for a stop, works it, closes the printer's need"),
  listed(WORKFLOW.STATION_TWIN, "A station's twin: running, servicing or offline; a fatal alarm returns the plate it held"),
  listed(WORKFLOW.PLATE_IN, "A plate arrived at a station: claims the order's parked need and answers with the job", true, PLATE_IN_INPUT_SCHEMA),
  listed(WORKFLOW.PLATE_OUT, "A station finished a plate or let it go: keeps the report on the order's need and closes it with the outcome", true, PLATE_OUT_INPUT_SCHEMA),
  listed(WORKFLOW.PLATE_NOTE, "A station reported progress on a plate it holds: keeps the report on the order's need", true),
  listed(WORKFLOW.MATERIAL_IN, 'A station scanned a liner of glue into a bay: answers with its batch and expiry, or turns it away'),
  listed(WORKFLOW.MATERIAL_OUT, 'A station took a liner of glue out of a bay'),
  listed(WORKFLOW.GANTRY_UNLOAD, "The gantry took a printed plate off a printer: it joins the site's record of the gantry's nest"),
  listed(WORKFLOW.GANTRY_EXIT, "The gantry set a printed plate on the outfeed: it leaves the site's record of the gantry's nest"),
  listed(WORKFLOW.GANTRY_STATE, "The gantry said what it holds: the site's record of its nest is reconciled, or the gantry is told it after a restart"),
  listed(WORKFLOW.REGISTER_LINER, 'The glue prep station registers a liner of mixed glue: its batch, its parts and when it expires', true, REGISTER_LINER_INPUT_SCHEMA),
  listed(WORKFLOW.FLOOR_TRIAL, 'Runs one sales order on the mock floor with the faults its flavor programs, and reports each unit\'s path to the bag', true, FLOOR_TRIAL_INPUT_SCHEMA),
  listed(WORKFLOW.FLOOR_TRIAL_SUITE, 'Runs several flavors of floor trial with shared settings, and reports whether every trial shipped', true, FLOOR_TRIAL_SUITE_INPUT_SCHEMA),
];

export const WORKER_QUEUES = [...new Set(workers.map((worker) => worker.taskQueue))];
