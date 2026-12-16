import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const escalations = vi.hoisted(() => ({ resolveBySignalKey: vi.fn() }));
vi.mock('@hotmeshio/long-tail', () => ({ createClient: vi.fn(() => ({ escalations })) }));
vi.mock('../../../../src/config/workflow-bot', () => ({ workflowBotId: vi.fn(async () => 'bot-1') }));

import { relayHandPick } from '../../../../src/activities/manual/relay';

describe('relayHandPick', () => {
  beforeEach(() => { escalations.resolveBySignalKey.mockReset(); vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("resolves the printer's row by its key with the harvester's answer", async () => {
    escalations.resolveBySignalKey.mockResolvedValue({ status: 200 });
    expect(await relayHandPick('hand-pick-S-1-A-1-1', { failed: false, repair: true, reason: 'nozzle-clog' })).toBe(true);
    expect(escalations.resolveBySignalKey).toHaveBeenCalledWith({ signalKey: 'hand-pick-S-1-A-1-1', resolverPayload: { failed: false, repair: true, reason: 'nozzle-clog' } });
  });

  it('looks again while the printer has yet to open its row', async () => {
    escalations.resolveBySignalKey.mockResolvedValueOnce({ status: 404 }).mockResolvedValueOnce({ status: 200 });
    const relayed = relayHandPick('k', {});
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await relayed).toBe(true);
    expect(escalations.resolveBySignalKey).toHaveBeenCalledTimes(2);
  });

  it('gives up after ten looks a second apart', async () => {
    escalations.resolveBySignalKey.mockResolvedValue({ status: 404 });
    const relayed = relayHandPick('k', {});
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await relayed).toBe(false);
    expect(escalations.resolveBySignalKey).toHaveBeenCalledTimes(10);
  });
});
