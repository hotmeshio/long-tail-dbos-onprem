import { PROCESSING_MODE } from '../../fleets/spec/protocol';
import { PROCESS_TYPE, type JobBody } from '../../fleets/station/job';
import type { StationJob } from '../order/station-job';

/** The nest each station works a carrier on. */
const NEST = 'nest-01';

export interface Station {
  machineId: string;
  process: string;
  serialNumber: string;
  fleetAccount: string;
  recipe: { id: string; version: string };
  /** Whether the station can divert a scrapped plate to a reject area of its own. */
  rejectArea: boolean;
}

export interface Need {
  id?: string;
  metadata?: { orderId?: string; processJobId?: string; job?: StationJob } | null;
}

/** The PROCESS job for a carrier whose need the station claimed: its recipe, and the order's files and settings. */
export function processJob(station: Station, carrierId: string, need: Need): JobBody {
  const job = need.metadata?.job;
  const productId = job?.productId ?? need.metadata?.orderId ?? carrierId;
  return {
    process_job_id: need.metadata?.processJobId ?? `pj-${need.id}`,
    process_type: PROCESS_TYPE[station.process] ?? station.process,
    recipe: { recipe_id: station.recipe.id, recipe_version: station.recipe.version, artifacts: job?.artifacts ?? [], process_parameters: job?.recipeParameters ?? {} },
    processing_mode: PROCESSING_MODE.PROCESS,
    units: [{ product_id: productId, work_order_id: job?.workOrderId ?? productId, carrier_id: carrierId, nest_id: NEST, process_parameters: job?.unitParameters ?? {} }],
  };
}

/** The BYPASS job for a carrier with no need at this station: it passes on untouched. */
export function bypassJob(station: Station, carrierId: string, scanId: string, order?: { orderId?: string; workOrderId?: string }): JobBody {
  const productId = order?.orderId ?? carrierId;
  return {
    process_job_id: `pj-bypass-${scanId.slice(0, 8)}`,
    process_type: PROCESS_TYPE[station.process] ?? station.process,
    recipe: { recipe_id: null, recipe_version: null, artifacts: [], process_parameters: {} },
    processing_mode: PROCESSING_MODE.BYPASS,
    units: [{ product_id: productId, work_order_id: order?.workOrderId ?? productId, carrier_id: carrierId, nest_id: NEST, process_parameters: {} }],
  };
}

/** The REJECT job for a scrapped plate: the station diverts it to its reject area and reports `reject_complete` (CR-15). */
export function rejectJob(station: Station, carrierId: string, scanId: string, order?: { orderId?: string; workOrderId?: string }): JobBody {
  const productId = order?.orderId ?? carrierId;
  return {
    ...bypassJob(station, carrierId, scanId, order),
    process_job_id: `pj-reject-${scanId.slice(0, 8)}`,
    processing_mode: PROCESSING_MODE.REJECT,
    units: [{ product_id: productId, work_order_id: order?.workOrderId ?? productId, carrier_id: carrierId, nest_id: NEST, process_parameters: {} }],
  };
}
