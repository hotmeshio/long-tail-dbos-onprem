import { loadConfig } from '../../modules/config';
import { ASSET, WAIT_TIMEOUT } from '../../modules/constants';
import { assetUrl } from '../../services/asset-server';
import type { MakeGlassesInput } from '../../types/production';

/** A file a station fetches for the plate it works. */
export interface JobFile {
  name: string;
  url: string;
  sha256: string;
}

/** What a print asks of a printer. */
export interface PrintPlan {
  gcodeUrl: string;
  sha256: string;
  printerModel: string;
  filament: string;
}

export interface PackPlan {
  binKey: string;
  destination: string;
  max: number;
  timeout: string;
  packageTimeout: string;
}

export interface OrderPlan {
  site: string;
  print: PrintPlan;
  jobFiles: JobFile[];
  pack: PackPlan;
  report: { baseSeconds: number; capSeconds: number };
}

/** Read the site's settings once per order, as a step, so a replay sees the values the order started with. */
export async function planOrder(input: MakeGlassesInput): Promise<OrderPlan> {
  const config = loadConfig();
  const frame = input.assets.find((asset) => asset.as === ASSET.FRAME);
  if (!frame) throw new Error(`order ${input.orderId} has no "${ASSET.FRAME}" file to print`);
  const jobFiles = input.assets.map((asset) => ({
    name: asset.name,
    url: assetUrl(config.assets.baseUrl, input.escalationId, asset.name),
    sha256: asset.sha256,
  }));
  return {
    site: config.siteId,
    print: {
      gcodeUrl: assetUrl(config.assets.baseUrl, input.escalationId, frame.name),
      sha256: frame.sha256,
      printerModel: config.print.model,
      filament: config.print.filament,
    },
    jobFiles,
    pack: {
      binKey: config.bin.key,
      destination: config.bin.destination,
      max: config.bin.max,
      timeout: config.bin.timeout,
      packageTimeout: WAIT_TIMEOUT.PACKAGE,
    },
    report: config.report,
  };
}
