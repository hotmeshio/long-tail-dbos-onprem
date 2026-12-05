import { Machines, api, type MachineDef } from '@hotmeshio/long-tail';

import { stationRecipe } from '../config/fleets';
import { workflowBotId } from '../config/workflow-bot';
import { PRINTER_STATE } from '../modules/constants';
import type { FleetPlan, MachineRef, PrintPlan, StationPlan } from './plan';

/** The printer an order prints on, and the plate on its bed. */
export interface PrinterChoice {
  station: StationPlan;
  serialNumber: string;
  plateId: string | null;
}

/** A twin's open escalation: the state it watches in, the plate it knows, and the key that ends it. */
export interface TwinRow {
  id: string;
  state: string | null;
  plateId: string | null;
  signalKey: string | null;
}

const MACHINE_WATCH = 'machine-watch';
const PAGE = 200;

function ok<T>(what: string, result: { status: number; data?: unknown; error?: string }): T {
  if (result.status >= 400) throw new Error(`${what}: ${result.error ?? result.status}`);
  return result.data as T;
}

function stationOf(row: Machines.MachineIndexRow): StationPlan {
  const recipe = stationRecipe(row.definition as unknown as MachineDef);
  return { machineId: row.machineId, role: row.role, process: row.process, recipeId: recipe.id, recipeVersion: recipe.version };
}

const free = (row: Machines.MachineIndexRow) => row.enabled && !row.health.attention && row.health.working === 0 && row.health.waiting === 0;

/** The newest open escalation a machine's twin parked: its watch. Null when no twin watches it. */
export async function twinRow(machine: MachineRef): Promise<TwinRow | null> {
  const { escalations } = await Machines.machineHistory(await workflowBotId(), { ...machine, status: 'pending', limit: 20 });
  const watch = escalations.find((e) => e.type === MACHINE_WATCH);
  if (!watch) return null;
  const md = (watch.metadata ?? {}) as Record<string, unknown>;
  return {
    id: watch.id,
    state: watch.subtype ?? null,
    plateId: typeof md.plateId === 'string' ? md.plateId : null,
    signalKey: typeof md.signalKey === 'string' ? md.signalKey : null,
  };
}

/**
 * Take an idle printer with a blank plate and nothing queued, as its twin
 * reports it: the order ends the twin's idling watch with `{ reserved }`. The
 * resolve is guarded, so of orders choosing at once one wins each printer and
 * the rest try the next. Null when none is free.
 */
export async function reservePrinter(print: Pick<PrintPlan, 'siteId' | 'fleetId'>, orderId: string): Promise<PrinterChoice | null> {
  const { machines } = await Machines.listMachines({ site: print.siteId, fleet: print.fleetId, state: PRINTER_STATE.IDLING, limit: PAGE });
  const userId = await workflowBotId();
  for (const row of machines.filter(free)) {
    const twin = await twinRow({ siteId: row.siteId, fleetId: row.fleetId, machineId: row.machineId, role: row.role });
    if (twin?.state !== PRINTER_STATE.IDLING || !twin.plateId || !twin.signalKey) continue;
    const taken = await api.escalations.resolveBySignalKey({ signalKey: twin.signalKey, resolverPayload: { reserved: orderId } }, { userId });
    if (taken.status === 404 || taken.status === 409) continue;
    ok('reserve printer', taken);
    return { station: stationOf(row), serialNumber: row.address ?? row.machineId, plateId: twin.plateId };
  }
  return null;
}

/** The station of `process` with the least work in hand, among those in service. */
export async function leastBusy(fleet: Pick<FleetPlan, 'siteId' | 'fleetId'>, process: string): Promise<StationPlan | null> {
  const { machines } = await Machines.listMachines({ site: fleet.siteId, fleet: fleet.fleetId, process, limit: PAGE });
  const ready = machines.filter((m) => m.enabled && !m.health.attention);
  ready.sort((a, b) => (a.health.working + a.health.waiting) - (b.health.working + b.health.waiting));
  return ready[0] ? stationOf(ready[0]) : null;
}

/** End a twin's open wait with what only the caller knows; the twin reads the payload. */
export async function tellTwin(signalKey: string, payload: Record<string, unknown>): Promise<void> {
  ok('tell twin', await api.escalations.resolveBySignalKey({ signalKey, resolverPayload: payload }, { userId: await workflowBotId() }));
}

/** Keep a printer from every dispatch while its plate is off the bed. */
export async function holdPrinter(printer: MachineRef, reason: string, signalKey: string): Promise<void> {
  const row = Machines.holdRow(Machines.targetOf(printer), reason);
  const result = await api.escalations.createEscalation({ ...row, signal_key: signalKey }, { userId: await workflowBotId() });
  if (result.status === 409) return;
  ok('hold printer', result);
}

/** Let the printer take work again: a blank plate is on its bed. */
export async function releaseHold(signalKey: string): Promise<void> {
  const result = await api.escalations.resolveBySignalKey({ signalKey, resolverPayload: { released: true } }, { userId: await workflowBotId() });
  if (result.status === 404 || result.status === 409) return;
  ok('release hold', result);
}
