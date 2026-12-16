import { randomBytes, randomInt } from 'node:crypto';

import { loadConfig } from '../../modules/config';
import { trialRunId, unitIdOf } from '../../modules/constants';
import { stageSalesOrder, type StoryItem } from '../../services/story';
import { programOf, trialSettings, type TrialInput, type TrialProgram } from '../../trials';
import type { SalesOrderInput } from '../../types/manufacturing';

/** Copies per item: a trial's units come two to an order, so an item makes more than one unit. */
const COPIES_PER_ITEM = 2;
const ITEM_LETTERS = 'ABCDEFGH';

export interface TrialPlan {
  program: TrialProgram;
  items: StoryItem[];
  deadlineMinutes: number;
}

/** The trial's items: `T-4F2A9C-A` twice, then `T-4F2A9C-B`, for three units. The first carries the trial's add-ons. */
export function trialItems(salesOrderId: string, units: number, addons: string[] = []): StoryItem[] {
  const items: StoryItem[] = [];
  for (let left = units, i = 0; left > 0; left -= COPIES_PER_ITEM, i += 1) {
    const first = i === 0 && addons.length ? { addons } : {};
    items.push({ orderId: `${salesOrderId}-${ITEM_LETTERS[i]}`, quantity: Math.min(COPIES_PER_ITEM, left), ...first });
  }
  return items;
}

/** Settle the trial once, as a step: its id, its seed, its units and its program. */
export async function planTrial(input: TrialInput): Promise<TrialPlan> {
  const settings = trialSettings(input);
  const salesOrderId = `T-${randomBytes(3).toString('hex').toUpperCase()}`;
  const items = trialItems(salesOrderId, settings.units, settings.addons);
  const units = items.flatMap((item) => Array.from({ length: item.quantity }, (_, i) => unitIdOf(item.orderId, i + 1)));
  const seed = settings.seed ?? randomInt(0, 2 ** 31 - 1);
  const program = programOf(settings, { trialId: salesOrderId, salesOrderId, seed, units });
  return { program, items, deadlineMinutes: settings.deadlineMinutes };
}

/** Write the trial's files where a claimed sales order keeps them. It is made on the trial's line; its outcome goes to the trial. */
export async function stageTrialOrder(plan: TrialPlan): Promise<SalesOrderInput> {
  const { salesOrderId } = plan.program;
  const order = await stageSalesOrder(loadConfig().assets.workDir, trialRunId(salesOrderId), salesOrderId, plan.items);
  return { ...order, trial: true, ...(plan.program.line ? { line: plan.program.line } : {}) };
}
