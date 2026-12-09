import { loadConfig } from '../../modules/config';
import { ASSET, type StationProcess } from '../../modules/constants';
import { assetUrl } from '../../services/asset-server';
import type { ManufacturingProfile, StagedItem } from '../../types/manufacturing';
import { stationJobs, type StationJob } from './station-job';

/** What a print asks of a printer: the file, and the profile every printer of the sales order shares. */
export interface PrintPlan extends ManufacturingProfile {
  gcodeUrl: string;
  sha256: string;
}

/** Where and how one unit is made. */
export interface OrderPlan {
  site: string;
  print: PrintPlan;
  stations: Record<StationProcess, StationJob>;
}

/** What a sales order needs from the site: its name and how it reports. */
export interface SalesOrderPlan {
  site: string;
  report: { baseSeconds: number; capSeconds: number };
}

/** Read the site's settings once per sales order, as a step, so a replay sees the values it started with. */
export async function planSalesOrder(): Promise<SalesOrderPlan> {
  const config = loadConfig();
  return { site: config.siteId, report: config.report };
}

/** Read the site's settings once per unit, as a step, so a replay sees the values the unit started with. */
export async function planOrder(input: { escalationId: string; item: StagedItem; profile: ManufacturingProfile }): Promise<OrderPlan> {
  const config = loadConfig();
  const frame = input.item.assets.find((asset) => asset.as === ASSET.FRAME);
  if (!frame) throw new Error(`order ${input.item.orderId} has no "${ASSET.FRAME}" file to print`);
  return {
    site: config.siteId,
    print: { gcodeUrl: assetUrl(config.assets.baseUrl, input.escalationId, frame.name), sha256: frame.sha256, ...input.profile },
    stations: stationJobs(input.escalationId, input.item, config.line.share),
  };
}
