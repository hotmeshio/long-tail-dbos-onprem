import type { OrderPlan } from '../../src/activities/order/plan';
import { stationJobs } from '../../src/activities/order/station-job';
import { FRAME_BYTES, FRAME_NAME, makeGlassesInput, sha256Of } from './order-fixtures';

type PrintPlan = OrderPlan['print'];
type PackPlan = OrderPlan['pack'];

export const GCODE_URL = `http://assets.invalid/esc-1/${FRAME_NAME}`;

export function printPlan(overrides: Partial<PrintPlan> = {}): PrintPlan {
  return { gcodeUrl: GCODE_URL, sha256: sha256Of(FRAME_BYTES), printerModel: 'P1S', filament: 'PLA', ...overrides };
}

export function packPlan(overrides: Partial<PackPlan> = {}): PackPlan {
  return { binKey: 'bin-7', destination: 'Portland', max: 12, timeout: '4h', packageTimeout: '24h', ...overrides };
}

/** The plan of one order on the example site. */
export function orderPlan(overrides: Partial<OrderPlan> = {}): OrderPlan {
  return {
    site: 'site-1',
    print: printPlan(),
    stations: stationJobs(makeGlassesInput(), { host: 'site-1', name: 'manufacturing' }),
    pack: packPlan(),
    report: { baseSeconds: 5, capSeconds: 300 },
    ...overrides,
  };
}
