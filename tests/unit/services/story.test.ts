import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ASSET, LOG_EVENTS, manufacturingKey, storyRunId } from '../../../src/modules/constants';
import { seedStory, stageStoryOrder, storyOrders, type StoryDeps } from '../../../src/services/story';
import { spyOnLog } from '../../helpers/log-spy';
import { sha256Of } from '../../helpers/order-fixtures';
import { makeWorkDir, type TempWorkDir } from '../../helpers/temp-work-dir';

const ORDER_ID = 'A-1042';

let work: TempWorkDir;
beforeEach(async () => {
  work = await makeWorkDir();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await work.remove();
});

describe('storyOrders', () => {
  it('names four orders, once each', () => {
    expect(storyOrders).toEqual(['A-1042', 'A-1043', 'A-1044', 'A-1045']);
  });
});

describe('stageStoryOrder', () => {
  it('writes the frame and prescription files and describes them', async () => {
    const input = await stageStoryOrder(work.path, ORDER_ID);
    expect(input.assets.map((asset) => asset.as)).toEqual([ASSET.FRAME, ASSET.PRESCRIPTION]);
    for (const asset of input.assets) {
      const content = await readFile(join(work.path, storyRunId(ORDER_ID), asset.name), 'utf8');
      expect(asset.sha256).toBe(sha256Of(content));
      expect(asset.size).toBe(Buffer.byteLength(content));
    }
  });

  it('runs under the story id and carries the cloud signal key', async () => {
    const input = await stageStoryOrder(work.path, ORDER_ID);
    expect(input.escalationId).toBe(storyRunId(ORDER_ID));
    expect(input.signalKey).toBe(manufacturingKey(ORDER_ID));
    expect(input.orderId).toBe(ORDER_ID);
  });

  it('stages the same files for the same order every time', async () => {
    const first = await stageStoryOrder(work.path, ORDER_ID);
    expect(await stageStoryOrder(work.path, ORDER_ID)).toEqual(first);
  });
});

describe('seedStory', () => {
  function deps(existing: (runId: string) => boolean) {
    const runs = { has: vi.fn(async (runId: string) => existing(runId)), start: vi.fn(async () => undefined) };
    const made: StoryDeps = { runs, workDir: work.path };
    return { made, runs };
  }

  it('starts an order that has no run and logs it', async () => {
    const logged = spyOnLog();
    const { made, runs } = deps(() => false);
    expect(await seedStory(made, [ORDER_ID])).toEqual([{ orderId: ORDER_ID, started: true }]);
    expect(runs.has).toHaveBeenCalledWith(storyRunId(ORDER_ID));
    expect(runs.start).toHaveBeenCalledWith(expect.objectContaining({ orderId: ORDER_ID, escalationId: storyRunId(ORDER_ID) }));
    expect(logged.contexts(LOG_EVENTS.STORY_ORDER_STARTED)).toEqual([{ orderId: ORDER_ID, runId: storyRunId(ORDER_ID) }]);
  });

  it('stages the files of an order before it starts the run', async () => {
    spyOnLog();
    const { made, runs } = deps(() => false);
    await seedStory(made, [ORDER_ID]);
    const [[input]] = runs.start.mock.calls as unknown as [[Awaited<ReturnType<typeof stageStoryOrder>>]];
    for (const asset of input.assets) {
      await expect(readFile(join(work.path, storyRunId(ORDER_ID), asset.name), 'utf8')).resolves.toBeTruthy();
    }
  });

  it('leaves an order that already has a run', async () => {
    const logged = spyOnLog();
    const { made, runs } = deps(() => true);
    expect(await seedStory(made, [ORDER_ID])).toEqual([{ orderId: ORDER_ID, started: false }]);
    expect(runs.start).not.toHaveBeenCalled();
    expect(logged.events()).toEqual([]);
  });

  it('works the orders in turn, starting only the missing ones', async () => {
    spyOnLog();
    const { made, runs } = deps((runId) => runId === storyRunId('A-1043'));
    const results = await seedStory(made, [ORDER_ID, 'A-1043', 'A-1044']);
    expect(results).toEqual([
      { orderId: ORDER_ID, started: true },
      { orderId: 'A-1043', started: false },
      { orderId: 'A-1044', started: true },
    ]);
    expect(runs.start).toHaveBeenCalledTimes(2);
  });

  it('seeds the four story orders by default', async () => {
    spyOnLog();
    const { made, runs } = deps(() => false);
    await seedStory(made);
    expect(runs.start).toHaveBeenCalledTimes(storyOrders.length);
  });

  it('throws when a run cannot start', async () => {
    spyOnLog();
    const { made, runs } = deps(() => false);
    runs.start.mockRejectedValueOnce(new Error('no executor'));
    await expect(seedStory(made, [ORDER_ID])).rejects.toThrow('no executor');
  });
});
