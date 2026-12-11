import { PROCESS, type StationProcess } from '../../modules/constants';
import type { Artifact } from '../../fleets/station/job';
import type { StagedAsset, StagedItem } from '../../types/manufacturing';

/** What one station is told for an order: the product, its work order, the files it reads and the settings it runs. */
export interface StationJob {
  productId: string;
  workOrderId: string;
  artifacts: Artifact[];
  recipeParameters: Record<string, unknown>;
  unitParameters: Record<string, unknown>;
}

export interface Share { host: string; name: string }

const CONTENT_TYPE: Record<string, string> = { '3mf': 'model/3mf', json: 'application/json' };
const OCTET = 'application/octet-stream';

/** The files each station reads: edging and mounting the frame's outline, inspecting the prescription. */
const FILES: Record<StationProcess, readonly string[]> = {
  [PROCESS.EDGING]: ['frame'],
  [PROCESS.MOUNTING]: ['frame'],
  [PROCESS.INSPECTING]: ['prescription'],
};

/** Settings every product a station runs shares: edging cuts and grinds, mounting heats, glues and rolls a cover. */
const RECIPE_PARAMETERS: Record<StationProcess, Record<string, unknown>> = {
  [PROCESS.EDGING]: { cut_tolerance_mm: 0.5, grind: true },
  [PROCESS.MOUNTING]: { heater_temp_c: 240, glue_ratio: '8:2', roller_small_s: 9, roller_large_s: 5.5 },
  [PROCESS.INSPECTING]: { standard: 'ANSI-Z80.1' },
};

/** A file on the site's share, as a UNC path: `\\site-1\manufacturing\<order dir>\<name>`. */
export function sharePath(share: Share, escalationId: string, name: string): string {
  return `\\\\${share.host}\\${share.name}\\${escalationId}\\${name}`;
}

const contentTypeOf = (name: string) => CONTENT_TYPE[name.split('.').pop()?.toLowerCase() ?? ''] ?? OCTET;

function artifactOf(escalationId: string, input: StagedItem, share: Share, asset: StagedAsset): Artifact {
  return {
    artifact_id: `${input.orderId}-${asset.as}`,
    file_path: sharePath(share, escalationId, asset.name),
    sha256: asset.sha256,
    content_type: contentTypeOf(asset.name),
    size_bytes: asset.size,
    product_id: input.orderId,
  };
}

function unitParameters(input: StagedItem, process: StationProcess): Record<string, unknown> {
  if (process === PROCESS.EDGING) return {};
  if (process === PROCESS.MOUNTING) return { cover_type: input.coating };
  return { right: input.prescription.right, left: input.prescription.left, pd_mm: input.prescription.pd };
}

/** The job each station runs for an order of the sales order: the work order is the sales order's run. */
export function stationJobs(escalationId: string, input: StagedItem, share: Share): Record<StationProcess, StationJob> {
  const jobOf = (process: StationProcess): StationJob => ({
    productId: input.orderId,
    workOrderId: escalationId,
    artifacts: input.assets.filter((asset) => FILES[process].includes(asset.as)).map((asset) => artifactOf(escalationId, input, share, asset)),
    recipeParameters: RECIPE_PARAMETERS[process],
    unitParameters: unitParameters(input, process),
  });
  return { [PROCESS.EDGING]: jobOf(PROCESS.EDGING), [PROCESS.MOUNTING]: jobOf(PROCESS.MOUNTING), [PROCESS.INSPECTING]: jobOf(PROCESS.INSPECTING) };
}
