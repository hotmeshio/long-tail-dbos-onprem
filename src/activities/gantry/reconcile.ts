import { NEST_CONTENT } from '../../fleets/spec/protocol';
import type { NestPlate } from '../../fleets/gantry/encode';
import type { NestEntry } from './nest';

/** A slot of the nest, as `gantry_state` says it. */
export interface StateSlot {
  slot?: number;
  content?: string;
  carrier_id?: string | null;
  action_id?: string | null;
  process_job_id?: string | null;
  product_id?: string | null;
  unloaded_at?: string | null;
}

/** What the gantry says it holds and is doing, as `gantry_state` carries it. */
export interface GantryStateView {
  state_known?: boolean | null;
  mode?: string | null;
  current_action?: { action_id?: string | null; action_type?: string | null; stage?: string | null } | null;
  queued_actions?: string[] | null;
  gripper_carrier_id?: string | null;
  nest_capacity?: number | null;
  nest?: StateSlot[] | null;
  magazine_blanks?: number | null;
}

/**
 * The site's record of a nest set against the gantry's word. A gantry that
 * forgot its nest is told the record (`restore`). Otherwise the gantry is the
 * truth for what is physically there: its plates `replace` the record, plates
 * the record held that it no longer has `exited` while no one was listening,
 * and plates it holds that the record never had are `strangers`.
 */
export interface Reconciled {
  restore: NestPlate[] | null;
  replace: NestEntry[] | null;
  exited: string[];
  strangers: string[];
}

const printedOf = (state: GantryStateView): StateSlot[] =>
  (state.nest ?? []).filter((slot) => slot.content === NEST_CONTENT.PRINTED && slot.carrier_id);

export function reconcileNest(site: NestEntry[], state: GantryStateView, now = new Date()): Reconciled {
  if (state.state_known === false) {
    const restore = site.map((entry) => ({ carrier_id: entry.carrierId, action_id: entry.actionId, process_job_id: entry.processJobId, product_id: entry.unitId }));
    return { restore, replace: null, exited: [], strangers: [] };
  }
  const known = new Map(site.map((entry) => [entry.carrierId, entry]));
  const replace = printedOf(state).map((slot): NestEntry => {
    const carrierId = String(slot.carrier_id);
    const kept = known.get(carrierId);
    return {
      carrierId,
      actionId: slot.action_id ?? kept?.actionId ?? null,
      processJobId: slot.process_job_id ?? kept?.processJobId ?? null,
      unitId: slot.product_id ?? kept?.unitId ?? null,
      printer: kept?.printer ?? null,
      unloadedAt: slot.unloaded_at ?? kept?.unloadedAt ?? now.toISOString(),
    };
  });
  const held = new Set(replace.map((entry) => entry.carrierId));
  return {
    restore: null,
    replace,
    exited: site.filter((entry) => !held.has(entry.carrierId)).map((entry) => entry.carrierId),
    strangers: replace.filter((entry) => !known.has(entry.carrierId)).map((entry) => entry.carrierId),
  };
}

/** Where one action stands by the gantry's word: unloaded into the nest, still under way or queued, or never taken. */
export type ActionStanding = { kind: 'unloaded'; picked: string } | { kind: 'pending' } | { kind: 'lost' };

export function actionStanding(state: GantryStateView, actionId: string): ActionStanding {
  const slot = printedOf(state).find((s) => s.action_id === actionId);
  if (slot) return { kind: 'unloaded', picked: String(slot.carrier_id) };
  if (state.current_action?.action_id === actionId || (state.queued_actions ?? []).includes(actionId)) return { kind: 'pending' };
  return { kind: 'lost' };
}
