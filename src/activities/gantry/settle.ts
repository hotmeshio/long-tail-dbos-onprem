import { Machines, createClient, type LTClient } from '@hotmeshio/long-tail';

import { workflowBotId } from '../../config/workflow-bot';
import { jobOf } from '../../fleets/printer/bambu/protocol';
import { MESSAGE } from '../../fleets/spec/protocol';
import type { StationMessage } from '../../floor/plate-request';
import { log } from '../../lib/logger';
import { findNeedRow, resolveNeedAs } from '../escalations/needs';
import { LOG_EVENTS, OUTCOME, ROLE } from '../../modules/constants';
import { keepInNest, nestOf, releaseFromNest, replaceNest, type NestEntry } from './nest';
import { reconcileNest, type GantryStateView, type Reconciled } from './reconcile';

/** The gantry a state or an exit came from. */
export interface GantryAt { siteId: string; fleetId: string; machineId: string }

let client: LTClient | undefined;
const siteClient = async () => (client ??= createClient({ auth: { userId: await workflowBotId() } }));

/** Ask the gantry to take back the names of the plates in its nest; the gateway sends it and resolves the row with its answer. */
async function askRestore(gantry: GantryAt, nest: Reconciled['restore']): Promise<void> {
  const target = Machines.targetOf({ ...gantry, role: ROLE.GANTRY });
  const lt = await siteClient();
  const created = await lt.escalations.create({
    ...Machines.commandRow(target, MESSAGE.RESTORE_GANTRY_STATE, { nest }),
    description: `${gantry.machineId}: restore the ${nest?.length ?? 0} plates in its nest`,
  });
  if (created.status >= 400) throw new Error(`restore ${gantry.machineId}'s nest: ${created.error ?? created.status}`);
}

/**
 * The gantry said what it holds. One that forgot its nest is told the
 * site's record; otherwise its word replaces the record, and any plate it
 * holds that the record never had is logged.
 */
export async function settleNest(gantry: GantryAt, state: GantryStateView): Promise<Reconciled> {
  const settled = reconcileNest(await nestOf(gantry.machineId), state);
  if (settled.restore) await askRestore(gantry, settled.restore);
  if (settled.replace) await replaceNest(gantry.machineId, settled.replace);
  // A plate that left while no one listened has left: its harvest is done
  for (const carrierId of settled.exited) await finishHarvest(gantry, carrierId);
  for (const carrierId of settled.strangers) log(LOG_EVENTS.GANTRY_NEST_STRANGER, { machineId: gantry.machineId, carrierId });
  log(LOG_EVENTS.GANTRY_NEST_SYNCED, {
    machineId: gantry.machineId, restored: settled.restore?.length ?? null, held: settled.replace?.length ?? null, exited: settled.exited.length,
  });
  return settled;
}

/** A plate the gantry took off a printer joins the site's record of its nest, named by its action and its finished print. */
export async function nestFromUnload(message: StationMessage): Promise<NestEntry | null> {
  const { carrier_id: carrierId, action_id: actionId, process_job_id: processJobId, printer_location: printer, ts } = message.event as Record<string, unknown>;
  if (typeof carrierId !== 'string' || !carrierId) return null;
  const job = typeof processJobId === 'string' ? processJobId : null;
  return keepInNest(message.machineId, {
    carrierId,
    actionId: typeof actionId === 'string' ? actionId : null,
    processJobId: job,
    unitId: (job && jobOf(job)?.unitId) || null,
    printer: typeof printer === 'string' ? printer : null,
    unloadedAt: typeof ts === 'string' ? ts : new Date().toISOString(),
  });
}

/**
 * The harvest whose plate has left the nest is done: the gantry resolves the
 * printer's need it held with the plates it read, so the printer wakes, the
 * unit's printing ends, and its next station's need is parked. False when no
 * harvest waits on the plate, as when its exit comes again.
 */
export async function finishHarvest(gantry: GantryAt, carrierId: string): Promise<boolean> {
  const need = await findNeedRow(ROLE.HARVESTING, { pickedCarrierId: carrierId });
  if (!need) return false;
  const { placedCarrierId, gantry: serial } = need.metadata;
  return resolveNeedAs(Machines.controllerName(gantry.siteId, gantry.fleetId), need.id, {
    outcome: OUTCOME.DONE, carrierId: placedCarrierId ?? null, pickedCarrierId: carrierId, gantry: serial ?? gantry.machineId,
  });
}

/** A plate the gantry set on the outfeed leaves the site's record of its nest, and its harvest is done. */
export async function exitFromNest(message: StationMessage): Promise<{ released: boolean; harvested: boolean }> {
  const carrierId = typeof message.event.carrier_id === 'string' ? message.event.carrier_id : '';
  if (!carrierId) return { released: false, harvested: false };
  const { released } = await releaseFromNest(message.machineId, carrierId);
  const harvested = await finishHarvest(gantryOf(message), carrierId);
  return { released, harvested };
}

const gantryOf = (message: StationMessage): GantryAt => ({ siteId: message.siteId ?? '', fleetId: message.lineId, machineId: message.machineId });

/** A state the gantry sent unasked, from its message. */
export const settleReported = (message: StationMessage): Promise<Reconciled> => settleNest(gantryOf(message), message.event as GantryStateView);
