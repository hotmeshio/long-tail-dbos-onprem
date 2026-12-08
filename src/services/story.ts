import { mkdir, writeFile } from 'node:fs/promises';

import { log } from '../lib/logger';
import { assetPath, hashFile, orderDir } from '../lib/work-dir';
import { ASSET, LOG_EVENTS, manufacturingKey, storyRunId, type AssetAlias } from '../modules/constants';
import type { Eye, MakeGlassesInput, StagedAsset } from '../types/manufacturing';
import type { ManufacturingRuns } from '../brokers/cloud-intake';

/** The orders the story starts, in the order they join the printing queue. */
export const storyOrders: string[] = ['A-1042', 'A-1043', 'A-1044', 'A-1045'];

const ORDER = { FRAME_STYLE: 'round-48', LENS_MATERIAL: 'polycarbonate', COATING: 'anti-glare', LOT_NUMBER: 'LOT-4417', PD: 63 } as const;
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

/** Write a story order's frame and prescription files where a claimed order keeps them. */
export async function stageStoryOrder(workDir: string, orderId: string): Promise<MakeGlassesInput> {
  const runId = storyRunId(orderId);
  const prescription = { right: RIGHT, left: LEFT, pd: ORDER.PD };
  await mkdir(orderDir(workDir, runId), { recursive: true });
  const assets = [
    await stageFile(workDir, runId, ASSET.FRAME, frameFile(ORDER.FRAME_STYLE), frameBytes(orderId)),
    await stageFile(workDir, runId, ASSET.PRESCRIPTION, PRESCRIPTION_FILE, JSON.stringify(prescription)),
  ];
  return {
    orderId,
    frameStyle: ORDER.FRAME_STYLE,
    lensMaterial: ORDER.LENS_MATERIAL,
    coating: ORDER.COATING,
    lotNumber: ORDER.LOT_NUMBER,
    prescription,
    signalKey: manufacturingKey(orderId),
    escalationId: runId,
    assets,
  };
}

export interface StoryDeps {
  runs: ManufacturingRuns;
  workDir: string;
}

export interface StoryResult { orderId: string; started: boolean }

/** Start each story order once. The brokers, machines and people take it from there. */
export async function seedStory(deps: StoryDeps, orders: string[] = storyOrders): Promise<StoryResult[]> {
  const results: StoryResult[] = [];
  for (const orderId of orders) {
    const runId = storyRunId(orderId);
    const started = !(await deps.runs.has(runId));
    if (started) {
      await deps.runs.start(await stageStoryOrder(deps.workDir, orderId));
      log(LOG_EVENTS.STORY_ORDER_STARTED, { orderId, runId });
    }
    results.push({ orderId, started });
  }
  return results;
}
