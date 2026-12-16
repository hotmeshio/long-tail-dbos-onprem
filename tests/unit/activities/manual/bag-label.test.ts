import { beforeEach, describe, expect, it, vi } from 'vitest';

const issueLabels = vi.hoisted(() => vi.fn());
vi.mock('@hotmeshio/long-tail/build/api/labels', () => ({ issueLabels }));
vi.mock('../../../../src/config/workflow-bot', () => ({ workflowBotId: vi.fn(async () => 'bot-1') }));
vi.mock('../../../../src/modules/config', () => ({ loadConfig: vi.fn(() => ({ labelPrinter: '10.0.0.40:9100' })) }));

import { printBagLabel } from '../../../../src/activities/manual/bag-label';

const BAG = { salesOrderId: 'S-1001', unitCount: 3, line: 'line-02' };

describe('printBagLabel', () => {
  beforeEach(() => { issueLabels.mockReset(); });

  it('sends the bag label to the label printer, as the workflow bot, keyed so a retry prints once', async () => {
    issueLabels.mockResolvedValue({ status: 200, data: { job: { id: 'job-7' } } });
    expect(await printBagLabel(BAG, 'esc-1-manual-bag-label')).toBe('job-7');
    expect(issueLabels).toHaveBeenCalledWith({
      template: 'bag',
      source: { kind: 'list', text: 'target,unitCount,line\nS-1001,3,line-02' },
      output: 'transport:zebra',
      destination: '10.0.0.40:9100',
      idempotencyKey: 'esc-1-manual-bag-label',
    }, { userId: 'bot-1' });
  });

  it('throws when the label cannot be issued or sent, so the step tries again', async () => {
    issueLabels.mockResolvedValue({ status: 502, error: 'printer unreachable' });
    await expect(printBagLabel(BAG, 'k')).rejects.toThrow('print the bag label for S-1001: printer unreachable');
  });
});
