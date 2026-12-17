import { beforeEach, describe, expect, it, vi } from 'vitest';

const create = vi.hoisted(() => vi.fn());
const cancel = vi.hoisted(() => vi.fn());
const createClient = vi.hoisted(() => vi.fn(() => ({ escalations: { create, cancel } })));
vi.mock('@hotmeshio/long-tail', () => ({ createClient }));
vi.mock('../../../../src/config/workflow-bot', () => ({ workflowBotId: vi.fn(async () => 'bot-1') }));

import { openHandoff, withdrawHandoff, type HandoffRow } from '../../../../src/activities/machines/handoff';

const ROW = { role: 'gantry', type: 'handoff', description: 'gantry-01 unloads the plate from PRN-001', metadata: { jobId: 'job-1' }, signal_key: 'handoff:job-1' } as unknown as HandoffRow;

beforeEach(() => { create.mockReset(); cancel.mockReset(); });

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

describe('withdrawHandoff', () => {
  it('cancels the handoff so the gateway lets it go', async () => {
    cancel.mockResolvedValue({ status: 200, data: { cancelled: true } });
    expect(await withdrawHandoff('h-1')).toBe(true);
    expect(cancel).toHaveBeenCalledWith({ id: 'h-1' });
  });

  it('leaves a handoff the machine already ended as it ended', async () => {
    cancel.mockResolvedValue({ status: 409, error: 'Escalation is not cancellable (already terminal)' });
    expect(await withdrawHandoff('h-1')).toBe(false);
  });

  it('throws when the cancel is refused for another reason, and does nothing without an id', async () => {
    cancel.mockResolvedValue({ status: 403, error: 'denied' });
    await expect(withdrawHandoff('h-1')).rejects.toThrow('withdraw handoff h-1: denied');
    expect(await withdrawHandoff('')).toBe(false);
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});
