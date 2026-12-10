import { beforeEach, describe, expect, it, vi } from 'vitest';

import { reportTrial } from '../../../../src/activities/trials/report-trial';

const resolveBySignalKey = vi.fn();
vi.mock('@hotmeshio/long-tail', () => ({ createClient: () => ({ escalations: { resolveBySignalKey } }) }));
vi.mock('../../../../src/config/workflow-bot', () => ({ workflowBotId: async () => 'bot-1' }));

const OUTCOME = { completed: true, site: 'site-1', salesOrderId: 'T-1' };

beforeEach(() => resolveBySignalKey.mockReset());

describe('reportTrial', () => {
  it("resolves the trial's row by its key with the outcome", async () => {
    resolveBySignalKey.mockResolvedValue({ status: 200 });
    expect(await reportTrial('T-1', OUTCOME)).toBe(true);
    expect(resolveBySignalKey).toHaveBeenCalledWith({ signalKey: 'trial-T-1', resolverPayload: OUTCOME });
  });

  it('counts a row already resolved as reported, and a missing row as not yet open', async () => {
    resolveBySignalKey.mockResolvedValueOnce({ status: 409 }).mockResolvedValueOnce({ status: 404 });
    expect(await reportTrial('T-1', OUTCOME)).toBe(true);
    expect(await reportTrial('T-1', OUTCOME)).toBe(false);
  });

  it('throws on any other refusal', async () => {
    resolveBySignalKey.mockResolvedValue({ status: 403, error: 'forbidden' });
    await expect(reportTrial('T-1', OUTCOME)).rejects.toThrow('report trial T-1: forbidden');
  });
});
