import { Machines } from '@hotmeshio/long-tail';
import { conditional } from '@hotmeshio/long-tail-dbos';

import * as cellActivities from '../activities/cell';
import type { PrinterChoice } from '../activities/cell';
import type { CellPlan, MachineRef, PrintPlan } from '../activities/plan';
import { proxySteps, sleepSeconds } from '../lib/durable';
import { ESCALATION_SUBTYPE, GANTRY_OP, PRINTER_STATE, routeKey } from '../modules/constants';
import { askOperator, handOff, type Hop, type HopOutcome, type Route } from './handoff';

const { DECISION } = Machines;
const { reservePrinter, twinRow, tellTwin } = proxySteps(cellActivities);

const PRINT_HOP = 0;
const UNLOAD_HOP = 1;
const MANUAL_HOP = 2;
/** How long an order waits for an idle printer before it queues on the fallback. */
const PRINTER_WAIT = { TRIES: 60, SECONDS: 5 } as const;
/** How long an order waits for the printer's twin to see the print done. */
const TWIN_WAIT = { TRIES: 30, SECONDS: 1 } as const;

export interface StageResult {
  done: boolean;
  notes?: string;
  /** The plate the frame rides on to finishing. */
  plateId?: string | null;
}

/** An idle printer with a blank plate, reserved for this order; the fallback printer when none comes free in time. */
async function choosePrinter(orderId: string, plan: PrintPlan): Promise<PrinterChoice> {
  for (let tries = 0; tries < PRINTER_WAIT.TRIES; tries++) {
    const choice = await reservePrinter(plan, orderId);
    if (choice) return choice;
    await sleepSeconds(PRINTER_WAIT.SECONDS);
  }
  return { station: plan.fallback, serialNumber: plan.fallbackSerial, plateId: null };
}

/** The printer's twin once it sees the print done and waits for the gantry. */
async function unloadingTwin(printer: MachineRef): Promise<cellActivities.TwinRow | null> {
  for (let tries = 0; tries < TWIN_WAIT.TRIES; tries++) {
    const twin = await twinRow(printer);
    if (twin?.state === PRINTER_STATE.UNLOADING && twin.signalKey) return twin;
    await sleepSeconds(TWIN_WAIT.SECONDS);
  }
  return null;
}

/**
 * The gantry takes the plate with the frame off the printer and sets it on the
 * conveyor. Then the order tells the printer's twin, which decides what the
 * printer does next. False when the gantry could not.
 */
async function unloadPlate(orderId: string, printer: MachineRef, plateId: string, cell: CellPlan): Promise<boolean> {
  const twin = await unloadingTwin(printer);
  const key = `${routeKey.print(orderId)}-unload-plate`;
  const reply = await conditional<Machines.CommandResolution>(key, {
    ...Machines.commandRow(Machines.targetOf(cell.gantry), GANTRY_OP.UNLOAD_PLATE, { printer: printer.machineId, plateId }),
    priority: 2,
    signalKey: key,
    timeout: cell.moveTimeout,
  });
  const moved = !!reply && reply.status === Machines.COMMAND_STATUS.COMPLETED;
  if (moved && twin?.signalKey) await tellTwin(twin.signalKey, { unloaded: true, plateId });
  return moved;
}

function readUnload(orderId: string, unload: HopOutcome): StageResult {
  if (!unload.received) return { done: false, notes: unload.answer?.note || unload.detail || `the frame for order ${orderId} was not unloaded` };
  const good = unload.answer?.unitsGood;
  if (typeof good === 'number' && good < 1) return { done: false, notes: unload.answer?.note || `the frame for order ${orderId} was scrapped at unload` };
  return { done: true };
}

/**
 * Print the order's frame on an idle printer with a blank plate. When the
 * print is done the gantry moves the plate to the conveyor and the frame rides
 * it to finishing; a person unloads it when the gantry cannot, or when the
 * printer had no plate. A print that stops goes to servicing: print again,
 * unload by hand, or scrap.
 */
export async function printFrame(orderId: string, frameStyle: string, plan: PrintPlan, cell: CellPlan): Promise<StageResult> {
  const { station, serialNumber, plateId } = await choosePrinter(orderId, plan);
  const printer: MachineRef = { siteId: plan.siteId, fleetId: plan.fleetId, machineId: station.machineId, role: station.role };
  const route: Route = {
    fleet: plan,
    routeKey: routeKey.print(orderId),
    orderId,
    carrierId: plateId,
    facets: { serialNumber, model: plan.model, ...(plateId ? { plateId } : {}) },
    artifact: { url: plan.artifactUrl, sha256: plan.artifactSha256 },
  };
  const printHop: Hop = {
    index: PRINT_HOP,
    from: null,
    to: station,
    subtype: ESCALATION_SUBTYPE.PRINTING,
    description: `Print the ${frameStyle} frame for order ${orderId} on ${station.machineId}`,
  };
  const unloadHop = (index: number, from: Hop['from']): Hop => ({
    index,
    from,
    to: null,
    subtype: ESCALATION_SUBTYPE.UNLOAD,
    description: `Unload the ${frameStyle} frame for order ${orderId} from ${station.machineId}`,
  });

  for (let attempt = 1; ; attempt++) {
    const printed = await handOff(route, printHop, attempt);
    if (printed.received) {
      if (plateId && (await unloadPlate(orderId, printer, plateId, cell))) return { done: true, plateId };
      const unloaded = readUnload(orderId, await handOff(route, unloadHop(UNLOAD_HOP, station), 1, attempt));
      // The printer may have taken a plate after this order chose it, so its twin is told whenever it waits on one
      const twin = await twinRow(printer);
      if (twin?.state === PRINTER_STATE.UNLOADING && twin.signalKey) await tellTwin(twin.signalKey, { unloaded: true, plateId: twin.plateId ?? plateId, byHand: true });
      return { ...unloaded, plateId };
    }
    const { decision, note } = await askOperator(route, printHop, attempt, 1, printed);
    if (decision === DECISION.RETRY) continue;
    if (decision === DECISION.MANUAL) return readUnload(orderId, await handOff(route, unloadHop(MANUAL_HOP, null), 1));
    return { done: false, notes: note || printed.detail || `the print for order ${orderId} was scrapped` };
  }
}
