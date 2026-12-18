import { REGISTER_LINER_INPUT_SCHEMA } from '../../../src/config/forms/liner-form';
import { PLATE_IN_INPUT_SCHEMA, PLATE_OUT_INPUT_SCHEMA } from '../../../src/config/forms/plate-forms';
import { PROVISION_MACHINE_INPUT_SCHEMA } from '../../../src/config/forms/provision-form';
import { FLOOR_TRIAL_INPUT_SCHEMA, FLOOR_TRIAL_SUITE_INPUT_SCHEMA } from '../../../src/config/forms/trial-form';
import { describe, expect, it } from 'vitest';

import { WORKER_QUEUES, workers } from '../../../src/config/workers';
import { TASK_QUEUE, WORKFLOW } from '../../../src/modules/constants';

describe('workers', () => {
  it('registers the sales order, unit, twin, plate, material, gantry nest and trial workflows on the site task queue', () => {
    expect(workers.map((worker) => worker.workflow)).toEqual([
      WORKFLOW.SALES_ORDER_PIPELINE, WORKFLOW.ORDER_PIPELINE, WORKFLOW.MANUAL_ORDER, WORKFLOW.MANUAL_PRINT, WORKFLOW.PROVISION_MACHINE, WORKFLOW.PRINTER_TWIN,
      WORKFLOW.GANTRY_TWIN, WORKFLOW.STATION_TWIN, WORKFLOW.PLATE_IN, WORKFLOW.PLATE_OUT, WORKFLOW.PLATE_NOTE,
      WORKFLOW.MATERIAL_IN, WORKFLOW.MATERIAL_OUT, WORKFLOW.GANTRY_UNLOAD, WORKFLOW.GANTRY_EXIT, WORKFLOW.GANTRY_STATE, WORKFLOW.REGISTER_LINER,
      WORKFLOW.FLOOR_TRIAL, WORKFLOW.FLOOR_TRIAL_SUITE,
    ]);
    for (const worker of workers) expect(worker.taskQueue).toBe(TASK_QUEUE);
  });

  it('describes each and opens the machine, station and trial workflows to invocation', () => {
    for (const worker of workers) expect(worker.config?.description).toBeTruthy();
    expect(workers.filter((worker) => worker.config?.invocable).map((worker) => worker.workflow)).toEqual([
      WORKFLOW.PROVISION_MACHINE, WORKFLOW.PLATE_IN, WORKFLOW.PLATE_OUT, WORKFLOW.PLATE_NOTE, WORKFLOW.REGISTER_LINER, WORKFLOW.FLOOR_TRIAL, WORKFLOW.FLOOR_TRIAL_SUITE,
    ]);
  });

  it('lists each task queue once', () => {
    expect(WORKER_QUEUES).toEqual([TASK_QUEUE]);
  });

  it('gives each invocable workflow its form', () => {
    const forms = Object.fromEntries(workers.filter((worker) => worker.config?.inputSchema).map((worker) => [worker.workflow, worker.config?.inputSchema]));
    expect(forms).toEqual({
      [WORKFLOW.PROVISION_MACHINE]: PROVISION_MACHINE_INPUT_SCHEMA,
      [WORKFLOW.PLATE_IN]: PLATE_IN_INPUT_SCHEMA,
      [WORKFLOW.PLATE_OUT]: PLATE_OUT_INPUT_SCHEMA,
      [WORKFLOW.REGISTER_LINER]: REGISTER_LINER_INPUT_SCHEMA,
      [WORKFLOW.FLOOR_TRIAL]: FLOOR_TRIAL_INPUT_SCHEMA,
      [WORKFLOW.FLOOR_TRIAL_SUITE]: FLOOR_TRIAL_SUITE_INPUT_SCHEMA,
    });
    for (const worker of workers.filter((each) => each.config?.inputSchema)) {
      expect(worker.config?.envelopeSchema).toEqual({ data: {}, metadata: {} });
    }
  });
});
