import type { OrderPlan, PrintPlan, SalesOrderPlan } from '../../src/activities/order/plan';
import { stationJobs } from '../../src/activities/order/station-job';
import { FRAME_BYTES, PROFILE, STAGED_FRAME_NAME, sha256Of, stagedItem } from './order-fixtures';

export const GCODE_URL = `http://assets.invalid/esc-1/${STAGED_FRAME_NAME}`;

export function printPlan(overrides: Partial<PrintPlan> = {}): PrintPlan {
  return { gcodeUrl: GCODE_URL, sha256: sha256Of(FRAME_BYTES), ...PROFILE, ...overrides };
}

/** The plan of one unit on the example site. */
export function orderPlan(overrides: Partial<OrderPlan> = {}): OrderPlan {
  return {
    site: 'site-1',
    print: printPlan(),
    stations: stationJobs('esc-1', stagedItem(), { host: 'site-1', name: 'manufacturing' }),
    ...overrides,
  };
}

/** The plan of one sales order on the example site. */
export function salesOrderPlan(overrides: Partial<SalesOrderPlan> = {}): SalesOrderPlan {
  return { site: 'site-1', report: { baseSeconds: 5, capSeconds: 300 }, ...overrides };
}
