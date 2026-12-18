import { describe, expect, it } from 'vitest';

import { ROLE } from '../../../src/modules/constants';
import { VERDICT, summarize, type TrialRow } from '../../../src/trials';
import { trialProgram } from '../../helpers/trial-program';

const program = trialProgram({ units: ['T-1-A-1', 'T-1-A-2'] });
let clock = Date.parse('2026-12-10T12:00:00Z');
const row = (role: string, unitId: string | null, status: string, extra: Partial<TrialRow> = {}): TrialRow => ({
  role, status, created_at: new Date((clock += 1000)).toISOString(), description: `${unitId} needs ${role}`,
  metadata: { salesOrderId: 'T-1', ...(unitId ? { unitId } : {}) }, ...extra,
});

describe('summarize', () => {
  it("tells each unit's path, its prints, stops and rejects, and the totals", () => {
    const rows: TrialRow[] = [
      row(ROLE.TRIALS, null, 'pending'),
      row(ROLE.PRIORITIZING, null, 'resolved', { metadata: { salesOrderId: 'T-1', ownerId: 'T-1' } }),
      row(ROLE.PRINTING, 'T-1-A-1', 'resolved'),
      row(ROLE.PRINTING, 'T-1-A-2', 'resolved'),
      row(ROLE.AUTOMATED_REVIEWING, 'T-1-A-1', 'resolved', {
        metadata: { salesOrderId: 'T-1', unitId: 'T-1-A-1', stoppedAt: 'printing', reason: 'failed' }, resolver_payload: JSON.stringify({ next: 'printing' }),
      }),
      row(ROLE.PRIORITIZING, null, 'resolved', { metadata: { salesOrderId: 'T-1', ownerId: 'T-1-A-1' } }),
      row(ROLE.PRINTING, 'T-1-A-1', 'resolved'),
      row(ROLE.TRIMMING, 'T-1-A-2', 'resolved'),
      row(ROLE.PACKAGING, 'T-1-A-2', 'resolved', { resolver_payload: { outcome: 'rejected', reason: 'fit' } }),
      row(ROLE.PACKAGING, 'T-1-A-2', 'resolved', { resolver_payload: '{"$trigger":"count"}' }),
      row(ROLE.PACKAGING, 'T-1-A-1', 'resolved', { resolver_payload: null }),
    ];
    const report = summarize(program, rows, true, 4.2);
    expect(report).toMatchObject({ trialId: 'T-1', verdict: VERDICT.SHIPPED, minutes: 4.2, open: [] });
    expect(report.units[0]).toEqual({
      unitId: 'T-1-A-1', path: ['printing', 'review printing (failed) → printing', 'prioritizing', 'printing', 'packed'], prints: 2, stops: 1, rejects: 0, bagged: true,
    });
    expect(report.units[1]).toMatchObject({ path: ['printing', 'trimming', 'packaging rejected (fit)', 'packed'], rejects: 1, bagged: true });
    expect(report.totals).toEqual({ units: 2, bagged: 2, prints: 3, stops: 1, rejects: 1 });
  });

  it("shows a failed harvest and a printer's servicing in the unit's path, and leaves out harvests that went through", () => {
    const rows: TrialRow[] = [
      row(ROLE.PRINTING, 'T-1-A-1', 'resolved'),
      row(ROLE.PRINT_SERVICING, 'T-1-A-1', 'resolved', { metadata: { unitId: 'T-1-A-1', code: '0300-8008' }, resolver_payload: { print: 'resume' } }),
      row(ROLE.HARVESTING, 'T-1-A-1', 'resolved', { metadata: { unitId: 'T-1-A-1' }, resolver_payload: { outcome: 'failed', code: 'no-part-on-bed' } }),
      row(ROLE.HARVESTING, 'T-1-A-1', 'resolved', { metadata: { unitId: 'T-1-A-1' }, resolver_payload: { outcome: 'done' } }),
      row(ROLE.TRIMMING, 'T-1-A-1', 'resolved'),
    ];
    expect(summarize(program, rows, false, 1).units[0].path).toEqual(['printing', 'print servicing (0300-8008) → resume', 'harvest failed (no-part-on-bed)', 'trimming']);
  });

  it('lists what is still open, and reads stuck when the bag did not close', () => {
    const report = summarize(program, [row(ROLE.TRIALS, null, 'pending'), row(ROLE.COVERING, 'T-1-A-1', 'pending')], false, 60, 'the trial stopped waiting');
    expect(report).toMatchObject({ verdict: VERDICT.STUCK, open: ['covering: T-1-A-1 needs covering'], notes: 'the trial stopped waiting' });
    expect(report.units[1]).toMatchObject({ path: [], bagged: false });
  });
});
