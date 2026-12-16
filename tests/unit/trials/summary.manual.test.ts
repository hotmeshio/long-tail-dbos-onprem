import { describe, expect, it } from 'vitest';

import { OUTCOME, ROLE } from '../../../src/modules/constants';
import { SET_OUTCOME } from '../../../src/modules/manual-line';
import { VERDICT, summarize, type TrialRow } from '../../../src/trials';
import { trialProgram } from '../../helpers/trial-program';

const program = trialProgram({ units: ['T-1-A-1', 'T-1-A-2'], line: 'line-02' });
let clock = Date.parse('2026-12-15T12:00:00Z');
const row = (role: string, status: string, metadata: Record<string, unknown>, resolver_payload?: Record<string, unknown>): TrialRow => ({
  role, status, created_at: new Date((clock += 1000)).toISOString(), metadata: { salesOrderId: 'T-1', ...metadata }, ...(resolver_payload ? { resolver_payload } : {}),
});
const printed = (unitId: string) => row(ROLE.PRINTING, 'resolved', { unitId }, { outcome: OUTCOME.DONE });
const done = { outcome: SET_OUTCOME.DONE };

describe('summarize, on the manual line', () => {
  it("tells the set's path as one bag and puts every unit in the bag when quality inspecting passes it", () => {
    const rows = [
      printed('T-1-A-1'), printed('T-1-A-2'),
      row(ROLE.HARVESTING, 'resolved', { frames: ['T-1-A-1', 'T-1-A-2'] }, { failed: ['T-1-A-2'], failReason: 'first-layer' }),
      printed('T-1-A-2'),
      row(ROLE.HARVESTING, 'resolved', { frames: ['T-1-A-2'] }, { failed: [] }),
      row(ROLE.GLUING, 'resolved', {}, done),
      row(ROLE.TRIMMING, 'resolved', {}, done),
      row(ROLE.QUALITY_INSPECTING, 'resolved', {}, { outcome: SET_OUTCOME.PROBLEM, sendBackTo: ROLE.TRIMMING, reason: 'rough-finish' }),
      row(ROLE.TRIMMING, 'resolved', {}, done),
      row(ROLE.QUALITY_INSPECTING, 'resolved', {}, done),
    ];
    const report = summarize(program, rows, true, 2);
    expect(report.verdict).toBe(VERDICT.SHIPPED);
    expect(report.set).toEqual([
      'harvest (2 frames): T-1-A-2 failed (first-layer)',
      'harvest (1 frame)',
      'gluing',
      'trimming',
      'quality-inspecting sent back to trimming (rough-finish)',
      'trimming',
      'quality-inspecting',
    ]);
    expect(report.totals).toEqual({ units: 2, bagged: 2, prints: 3, stops: 0, rejects: 1 });
  });

  it('counts each manual review as a stop, and leaves the units out of the bag until the set passes', () => {
    const rows = [
      printed('T-1-A-1'),
      row(ROLE.HARVESTING, 'cancelled', { frames: ['T-1-A-1'] }),
      row(ROLE.MANUAL_REVIEWING, 'resolved', { stoppedAt: 'harvesting', reason: 'the harvesting wait was cancelled' }, { next: 'printing' }),
      row(ROLE.GLUING, 'pending', {}),
    ];
    const report = summarize(program, rows, false, 5);
    expect(report.set).toEqual(['harvest (1 frame)', 'review harvesting (the harvesting wait was cancelled) → printing', 'gluing']);
    expect(report.totals).toMatchObject({ bagged: 0, stops: 1 });
    expect(report.open).toEqual(['gluing: ']);
  });

  it('reports no set for a trial on the automated line', () => {
    expect(summarize(trialProgram(), [printed('T-1-A-1')], true, 1)).not.toHaveProperty('set');
  });
});
