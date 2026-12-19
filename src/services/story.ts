import { mkdir, writeFile } from 'node:fs/promises';

import { log } from '../lib/logger';
import { assetPath, hashFile, orderDir } from '../lib/work-dir';
import { ASSET, LOG_EVENTS, NOZZLE_DEFAULT, manufacturingKey, storyRunId, type AssetAlias } from '../modules/constants';
import type { Eye, ManufacturingProfile, SalesOrderInput, StagedAsset, StagedItem } from '../types/manufacturing';
import type { ManufacturingRuns } from '../brokers/cloud-intake';

/** One story item: an order, how many copies of it to make, and the add-ons they carry. */
export interface StoryItem { orderId: string; quantity: number; addons?: string[] }

/** A story sales order: two items, three units, one printer each on one line. */
export interface StorySalesOrder { salesOrderId: string; items: StoryItem[] }

/** The story on the automated line: an odd sales order number. */
export const storySalesOrder: StorySalesOrder = { salesOrderId: 'S-1001', items: [{ orderId: 'A-1042', quantity: 2 }, { orderId: 'A-1043', quantity: 1 }] };
/** The story on the manual line: an even sales order number. */
export const manualStorySalesOrder: StorySalesOrder = { salesOrderId: 'S-1002', items: [{ orderId: 'A-1040', quantity: 2, addons: ['temple-engraving'] }, { orderId: 'A-1041', quantity: 1 }] };
/** Both stories, one per line. */
export const storySalesOrders: StorySalesOrder[] = [storySalesOrder, manualStorySalesOrder];

/** A one-item story sales order: `S-2001` makes its units of `A-2001`. */
export function storySalesOrderOf(salesOrderId: string, units: number): StorySalesOrder {
  const number = /^S-(\d+)$/.exec(salesOrderId)?.[1];
  if (!number) throw new Error(`a story sales order id is S- and a number, got "${salesOrderId}"`);
  if (!Number.isInteger(units) || units < 1) throw new Error(`a story sales order makes 1 unit or more, got "${units}"`);
  return { salesOrderId, items: [{ orderId: `A-${number}`, quantity: units }] };
}

const ORDER = { FRAME_STYLE: 'round-48', LENS_MATERIAL: 'polycarbonate', COATING: 'anti-glare', LOT_NUMBER: 'LOT-4417', PD: 63 } as const;
const PROFILE: ManufacturingProfile = { printerModel: 'P1S', filament: 'PLA', nozzle: NOZZLE_DEFAULT };
const RIGHT: Eye = { sphere: -1.25, cylinder: -0.5, axis: 90, add: 0 };
const LEFT: Eye = { sphere: -1, cylinder: -0.25, axis: 85, add: 0 };
const PRESCRIPTION_FILE = 'prescription.json';
const frameFile = (frameStyle: string) => `${frameStyle}.gcode.3mf`;
const frameBytes = (orderId: string) => `; ${ORDER.FRAME_STYLE} frame for ${orderId}\nG28\nG1 X48 Y20\n`;

async function stageFile(workDir: string, runId: string, as: AssetAlias, name: string, content: string): Promise<StagedAsset> {
  const path = assetPath(workDir, runId, name);
  await writeFile(path, content);
  return { as, name, ...(await hashFile(path)) };
}

/** Write one item's frame and prescription files under its order id, where a claimed sales order keeps them. */
async function stageItem(workDir: string, runId: string, { orderId, quantity, addons }: StoryItem): Promise<StagedItem> {
  const prescription = { right: RIGHT, left: LEFT, pd: ORDER.PD };
  const assets = [
    await stageFile(workDir, runId, ASSET.FRAME, `${orderId}-${frameFile(ORDER.FRAME_STYLE)}`, frameBytes(orderId)),
    await stageFile(workDir, runId, ASSET.PRESCRIPTION, `${orderId}-${PRESCRIPTION_FILE}`, JSON.stringify(prescription)),
  ];
  return {
    orderId,
    quantity,
    frameStyle: ORDER.FRAME_STYLE,
    lensMaterial: ORDER.LENS_MATERIAL,
    coating: ORDER.COATING,
    lotNumber: ORDER.LOT_NUMBER,
    prescription,
    assets,
    ...(addons?.length ? { addons } : {}),
  };
}

/** Write a sales order's files under its run, where a claimed sales order keeps them. */
export async function stageSalesOrder(workDir: string, runId: string, salesOrderId: string, items: StoryItem[]): Promise<SalesOrderInput> {
  await mkdir(orderDir(workDir, runId), { recursive: true });
  const staged: StagedItem[] = [];
  for (const item of items) staged.push(await stageItem(workDir, runId, item));
  return { salesOrderId, profile: PROFILE, signalKey: manufacturingKey(salesOrderId), escalationId: runId, items: staged };
}

/** Write a story sales order's files where a claimed sales order keeps them. */
export function stageStorySalesOrder(workDir: string, salesOrderId: string, items: StoryItem[]): Promise<SalesOrderInput> {
  return stageSalesOrder(workDir, storyRunId(salesOrderId), salesOrderId, items);
}

export interface StoryDeps {
  runs: ManufacturingRuns;
  workDir: string;
}

export interface StoryResult { salesOrderId: string; started: boolean }

/** Start the story sales order once. The brokers, machines and people take it from there. */
export async function seedStory(deps: StoryDeps, order = storySalesOrder): Promise<StoryResult> {
  const { salesOrderId, items } = order;
  const runId = storyRunId(salesOrderId);
  const started = !(await deps.runs.has(runId));
  if (started) {
    await deps.runs.start(await stageStorySalesOrder(deps.workDir, salesOrderId, items));
    log(LOG_EVENTS.STORY_ORDER_STARTED, { salesOrderId, runId, units: items.reduce((n, item) => n + item.quantity, 0) });
  }
  return { salesOrderId, started };
}
