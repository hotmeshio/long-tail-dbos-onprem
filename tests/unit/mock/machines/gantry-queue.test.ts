import { describe, expect, it, vi } from 'vitest';

import { GantryQueue } from '../../../../mock/machines/gantry-queue';

const tick = () => new Promise((done) => setTimeout(done, 1));

describe('GantryQueue', () => {
  it('takes work at once and does it one piece at a time, in the order it came', async () => {
    const done: string[] = [];
    const onEmpty = vi.fn();
    const queue = new GantryQueue(onEmpty, vi.fn());
    for (const id of ['a', 'b', 'c']) queue.push({ actionId: id, run: async () => { await tick(); done.push(id); } });
    expect(queue.busy).toBe(true);
    expect(queue.queued()).toEqual(['b', 'c']);
    await queue.idle();
    expect(done).toEqual(['a', 'b', 'c']);
    expect([queue.busy, onEmpty.mock.calls.length]).toEqual([false, 1]);
  });

  it('carries on past a piece of work that failed, and lists only actions as queued', async () => {
    const onError = vi.fn();
    const queue = new GantryQueue(vi.fn(), onError);
    queue.push({ actionId: 'a', run: async () => { throw new Error('jammed'); } });
    queue.push({ actionId: null, run: async () => undefined });
    queue.push({ actionId: 'c', run: async () => undefined });
    expect(queue.queued()).toEqual(['c']);
    await queue.idle();
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'jammed' }));
  });
});
