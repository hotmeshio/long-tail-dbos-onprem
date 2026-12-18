import { describe, expect, it } from 'vitest';

import { actionStanding, reconcileNest } from '../../../../src/activities/gantry/reconcile';
import type { NestEntry } from '../../../../src/activities/gantry/nest';
import { NEST_CONTENT } from '../../../../src/fleets/spec/protocol';

const NOW = new Date('2026-12-18T16:00:00.000Z');
const kept = (n: number): NestEntry => ({ carrierId: `PL-${n}`, actionId: `a-${n}`, processJobId: `job~U-${n}`, unitId: `U-${n}`, printer: `line-01-P0${n}`, unloadedAt: `2026-12-18T15:0${n}:00.000Z` });
const slot = (n: number, extra: Record<string, unknown> = {}) => ({ slot: n, content: NEST_CONTENT.PRINTED, carrier_id: `PL-${n}`, action_id: `a-${n}`, process_job_id: `job~U-${n}`, product_id: `U-${n}`, ...extra });

describe('reconcileNest', () => {
  it('tells a gantry that forgot its nest the plates the site recorded, oldest first', () => {
    expect(reconcileNest([kept(1), kept(2)], { state_known: false, nest: [] }, NOW)).toEqual({
      restore: [
        { carrier_id: 'PL-1', action_id: 'a-1', process_job_id: 'job~U-1', product_id: 'U-1' },
        { carrier_id: 'PL-2', action_id: 'a-2', process_job_id: 'job~U-2', product_id: 'U-2' },
      ],
      replace: null, exited: [], strangers: [],
    });
    expect(reconcileNest([], { state_known: false }, NOW).restore).toEqual([]);
  });

  it("takes the gantry's word: plates it no longer holds left unseen, and plates the record never had are strangers", () => {
    const settled = reconcileNest([kept(1), kept(2)], {
      state_known: true,
      nest: [slot(2), slot(3, { unloaded_at: null }), { slot: 4, content: NEST_CONTENT.BLANK, carrier_id: 'PL-B1' }, { slot: 5, content: NEST_CONTENT.PRINTED, carrier_id: null }],
    }, NOW);
    expect(settled.exited).toEqual(['PL-1']);
    expect(settled.strangers).toEqual(['PL-3']);
    expect(settled.replace).toEqual([
      { ...kept(2) },
      { carrierId: 'PL-3', actionId: 'a-3', processJobId: 'job~U-3', unitId: 'U-3', printer: null, unloadedAt: NOW.toISOString() },
    ]);
    expect(settled.restore).toBeNull();
  });
});

describe('actionStanding', () => {
  const state = { nest: [slot(1)], current_action: { action_id: 'a-2' }, queued_actions: ['a-3'] };

  it('reads an action whose plate is in the nest as unloaded, one under way or queued as pending, and any other as lost', () => {
    expect(actionStanding(state, 'a-1')).toEqual({ kind: 'unloaded', picked: 'PL-1' });
    expect(actionStanding(state, 'a-2')).toEqual({ kind: 'pending' });
    expect(actionStanding(state, 'a-3')).toEqual({ kind: 'pending' });
    expect(actionStanding(state, 'a-9')).toEqual({ kind: 'lost' });
    expect(actionStanding({}, 'a-1')).toEqual({ kind: 'lost' });
  });
});
