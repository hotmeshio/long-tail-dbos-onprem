import { beforeEach, describe, expect, it, vi } from 'vitest';

const create = vi.hoisted(() => vi.fn());
const createClient = vi.hoisted(() => vi.fn(() => ({ escalations: { create } })));
vi.mock('@hotmeshio/long-tail', () => ({ createClient }));
vi.mock('../../../../src/config/workflow-bot', () => ({ workflowBotId: vi.fn(async () => 'bot-1') }));

import { openHandoff, type HandoffRow } from '../../../../src/activities/machines/handoff';

const ROW = { role: 'gantry', type: 'handoff', description: 'gantry-01 swaps the plate on PRN-001', metadata: { jobId: 'job-1' }, signal_key: 'handoff:job-1' } as unknown as HandoffRow;

beforeEach(() => create.mockReset());

describe('openHandoff', () => {
  it('parks the handoff as the workflow bot and returns its id', async () => {
    create.mockResolvedValue({ status: 201, data: { id: 'h-1' } });
    expect(await openHandoff(ROW)).toEqual({ id: 'h-1' });
    expect(create).toHaveBeenCalledWith(ROW);
    expect(createClient).toHaveBeenCalledWith({ auth: { userId: 'bot-1' } });
  });

  it('reuses one client across handoffs', async () => {
    create.mockResolvedValue({ status: 200, data: { id: 'h-2' } });
    await openHandoff(ROW);
    await openHandoff(ROW);
    expect(createClient).toHaveBeenCalledTimes(1);
  });

  it('throws naming the signal key when the row is refused', async () => {
    create.mockResolvedValue({ status: 409, error: 'taken' });
    await expect(openHandoff(ROW)).rejects.toThrow('park handoff handoff:job-1: taken');
  });
});
