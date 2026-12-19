import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ASSET, LOG_EVENTS, manufacturingKey, storyRunId } from '../../../src/modules/constants';
import { LINE, lineOfSalesOrder } from '../../../src/modules/manual-line';
import { manualStorySalesOrder, seedStory, stageStorySalesOrder, storySalesOrder, storySalesOrderOf, storySalesOrders, type StoryDeps } from '../../../src/services/story';
import { spyOnLog } from '../../helpers/log-spy';
import { sha256Of } from '../../helpers/order-fixtures';
import { makeWorkDir, type TempWorkDir } from '../../helpers/temp-work-dir';

const { salesOrderId: SALES_ORDER_ID, items: ITEMS } = storySalesOrder;
const RUN_ID = storyRunId(SALES_ORDER_ID);

let work: TempWorkDir;
beforeEach(async () => {
  work = await makeWorkDir();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await work.remove();
});

describe('storySalesOrder', () => {
  it('names one sales order of two items and three units', () => {
    expect(storySalesOrder).toEqual({ salesOrderId: 'S-1001', items: [{ orderId: 'A-1042', quantity: 2 }, { orderId: 'A-1043', quantity: 1 }] });
  });

  it('tells one story per line: an odd sales order on the automated line, an even one on the manual line', () => {
    expect(storySalesOrders).toEqual([storySalesOrder, manualStorySalesOrder]);
    expect(storySalesOrders.map((order) => lineOfSalesOrder(order.salesOrderId))).toEqual([LINE.AUTOMATED, LINE.MANUAL]);
    expect(manualStorySalesOrder.items.reduce((units, item) => units + item.quantity, 0)).toBe(3);
  });
});

describe('stageStorySalesOrder', () => {
  it("writes each item's frame and prescription under its order id and describes them", async () => {
    const input = await stageStorySalesOrder(work.path, SALES_ORDER_ID, ITEMS);
    expect(input.items.map((item) => [item.orderId, item.quantity])).toEqual([['A-1042', 2], ['A-1043', 1]]);
    for (const item of input.items) {
      expect(item.assets.map((asset) => asset.as)).toEqual([ASSET.FRAME, ASSET.PRESCRIPTION]);
      for (const asset of item.assets) {
        expect(asset.name.startsWith(`${item.orderId}-`)).toBe(true);
        const content = await readFile(join(work.path, RUN_ID, asset.name), 'utf8');
        expect(asset.sha256).toBe(sha256Of(content));
        expect(asset.size).toBe(Buffer.byteLength(content));
      }
    }
  });

  it('runs under the story id with the cloud signal key and one profile', async () => {
    const input = await stageStorySalesOrder(work.path, SALES_ORDER_ID, ITEMS);
    expect(input.escalationId).toBe(RUN_ID);
    expect(input.signalKey).toBe(manufacturingKey(SALES_ORDER_ID));
    expect(input.salesOrderId).toBe(SALES_ORDER_ID);
    expect(input.profile).toEqual({ printerModel: 'P1S', filament: 'PLA', nozzle: '0.4' });
  });

  it('stages the same files for the same sales order every time', async () => {
    const first = await stageStorySalesOrder(work.path, SALES_ORDER_ID, ITEMS);
    expect(await stageStorySalesOrder(work.path, SALES_ORDER_ID, ITEMS)).toEqual(first);
  });
});

describe('storySalesOrderOf', () => {
  it('makes the units of the order that shares the sales order number', () => {
    expect(storySalesOrderOf('S-2001', 2)).toEqual({ salesOrderId: 'S-2001', items: [{ orderId: 'A-2001', quantity: 2 }] });
  });

  it('throws on an id with no number, or on no units', () => {
    expect(() => storySalesOrderOf('2001', 1)).toThrow('a story sales order id is S- and a number, got "2001"');
    expect(() => storySalesOrderOf('S-2001', 0)).toThrow('a story sales order makes 1 unit or more, got "0"');
    expect(() => storySalesOrderOf('S-2001', Number('two'))).toThrow('got "NaN"');
  });
});

describe('seedStory', () => {
  function deps(existing: boolean) {
    const runs = { has: vi.fn(async () => existing), start: vi.fn(async () => undefined) };
    const made: StoryDeps = { runs, workDir: work.path };
    return { made, runs };
  }

  it('starts the sales order when it has no run and logs it', async () => {
    const logged = spyOnLog();
    const { made, runs } = deps(false);
    expect(await seedStory(made)).toEqual({ salesOrderId: SALES_ORDER_ID, started: true });
    expect(runs.has).toHaveBeenCalledWith(RUN_ID);
    expect(runs.start).toHaveBeenCalledWith(expect.objectContaining({ salesOrderId: SALES_ORDER_ID, escalationId: RUN_ID }));
    expect(logged.contexts(LOG_EVENTS.STORY_ORDER_STARTED)).toEqual([{ salesOrderId: SALES_ORDER_ID, runId: RUN_ID, units: 3 }]);
  });

  it('stages the files before it starts the run', async () => {
    spyOnLog();
    const { made, runs } = deps(false);
    await seedStory(made);
    const [[input]] = runs.start.mock.calls as unknown as [[Awaited<ReturnType<typeof stageStorySalesOrder>>]];
    for (const asset of input.items.flatMap((item) => item.assets)) {
      await expect(readFile(join(work.path, RUN_ID, asset.name), 'utf8')).resolves.toBeTruthy();
    }
  });

  it('leaves a sales order that already has a run', async () => {
    const logged = spyOnLog();
    const { made, runs } = deps(true);
    expect(await seedStory(made)).toEqual({ salesOrderId: SALES_ORDER_ID, started: false });
    expect(runs.start).not.toHaveBeenCalled();
    expect(logged.events()).toEqual([]);
  });

  it('starts another sales order when given one', async () => {
    spyOnLog();
    const { made, runs } = deps(false);
    await seedStory(made, { salesOrderId: 'S-2002', items: [{ orderId: 'B-1', quantity: 1 }] });
    expect(runs.start).toHaveBeenCalledWith(expect.objectContaining({ salesOrderId: 'S-2002', escalationId: storyRunId('S-2002') }));
  });

  it('throws when the run cannot start', async () => {
    spyOnLog();
    const { made, runs } = deps(false);
    runs.start.mockRejectedValueOnce(new Error('no executor'));
    await expect(seedStory(made)).rejects.toThrow('no executor');
  });
});
