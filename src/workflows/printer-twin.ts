import { DBOS } from '@dbos-inc/dbos-sdk';
import { Machines } from '@hotmeshio/long-tail';
import { conditional, type LTAccumulatorResult } from '@hotmeshio/long-tail-dbos';

import * as cellActivities from '../activities/cell';
import type { MachineRef } from '../activities/plan';
import { proxySteps } from '../lib/durable';
import { GANTRY_OP, PRINTER_STATE, ROLE, WORKFLOW, type GantryOp, type PrinterState } from '../modules/constants';
import { PRINTER_WATCH, nextPrinterState } from './twin-watch';

const { holdPrinter, releaseHold } = proxySteps(cellActivities);

type WatchItem = Machines.WatchItem;
type WatchResolution = Machines.WatchResolution;

export interface PrinterTwinInput {
  printer: MachineRef;
  serialNumber: string;
  gantry: MachineRef;
  /** How long one gantry move may take. */
  moveTimeout: string;
  /** Prints between services. */
  serviceEvery: number;
  generation?: number;
  state?: PrinterState;
  resume?: PrinterState;
  plateId?: string | null;
  prints?: number;
  /** The signal key of the hold the twin keeps on the printer while its plate is off, when one is open. */
  hold?: string | null;
}

export interface PrinterTwinResult {
  machineId: string;
  state: PrinterState;
  stopped?: string;
  next?: string;
}

/** States per run before the twin hands on to a fresh run. */
const STATES_PER_RUN = Number(process.env.TWIN_STATES_PER_RUN ?? 50);
/** A watch resolves itself well before this; it bounds one the gateway never serves. */
const WATCH_TIMEOUT = '2d';
const SERVICE_TIMEOUT = '7d';
const SERVICE_PRIORITY = 2;

export const twinWorkflowId = (machine: Pick<MachineRef, 'fleetId' | 'machineId'>, generation = 0) =>
  `twin-${machine.fleetId}-${machine.machineId}${generation ? `-g${generation}` : ''}`;

const keyOf = (input: PrinterTwinInput, n: number, what: string) => `${twinWorkflowId(input.printer, input.generation)}-${n}-${what}`;

/** The watch for one state, tagged so the printer's story can be found and so a workflow can end it with news. */
export function printerTwinRow(input: PrinterTwinInput, state: Exclude<PrinterState, 'unplated'>, signalKey: string, plateId: string | null, reservedFor: string | null = null) {
  const said = `${input.printer.machineId} ${state}${plateId ? ` · ${plateId}` : ''}${reservedFor ? ` for ${reservedFor}` : ''}`;
  const row = Machines.machineWatch(Machines.targetOf(input.printer), PRINTER_WATCH[state], said);
  return {
    ...row,
    subtype: state,
    metadata: { ...row.metadata, serialNumber: input.serialNumber, signalKey, ...(plateId ? { plateId } : {}) },
  };
}

/** Ask the gantry for one move; true when it reports the plate down. */
async function moveGantry(input: PrinterTwinInput, op: GantryOp, plateId: string, key: string): Promise<boolean> {
  const reply = await conditional<Machines.CommandResolution>(key, {
    ...Machines.commandRow(Machines.targetOf(input.gantry), op, { printer: input.printer.machineId, plateId }),
    priority: 2,
    signalKey: key,
    timeout: input.moveTimeout,
  });
  return !!reply && reply.accepted !== false && reply.status === Machines.COMMAND_STATUS.COMPLETED;
}

/** Why the printer takes no work: true from the plate coming off until a blank one is set. */
export const holdReason = (plateId: string | null) => `${plateId ? `plate ${plateId} is off` : 'the plate is off'}; no work until a blank plate is set`;

/** A person services the printer, with no plate on it; the machine index shows it unplated meanwhile. */
async function serviceByHand(input: PrinterTwinInput, why: string, key: string): Promise<void> {
  const { siteId, fleetId, machineId } = input.printer;
  await conditional<Record<string, unknown>>(key, {
    role: ROLE.PRINTER_SERVICE,
    type: 'machine-service',
    subtype: PRINTER_STATE.UNPLATED,
    description: `Service ${machineId}: ${why}`,
    priority: SERVICE_PRIORITY,
    metadata: { siteId, fleetId, machineId, serialNumber: input.serialNumber, machineState: PRINTER_STATE.UNPLATED },
    signalKey: key,
    timeout: SERVICE_TIMEOUT,
  });
}

/**
 * The printer's twin, alive as long as the printer is. It parks one watch per
 * state and sleeps; the printers' gateway wakes it when the state changes.
 * When a print is done it holds the printer and waits for the order to say the
 * gantry has taken the plate. Then it asks the gantry for a blank plate and
 * lets the printer take work again, or, when the printer is due, sends it to a
 * person for service first.
 */
export async function printerTwin(input: PrinterTwinInput): Promise<PrinterTwinResult> {
  const generation = input.generation ?? 0;
  let state = input.state ?? PRINTER_STATE.UNPLATED;
  let resume = input.resume ?? state;
  let plateId = input.plateId ?? null;
  let prints = input.prints ?? 0;
  let hold = input.hold ?? null;
  let reservedFor: string | null = null;

  for (let n = 0; n < STATES_PER_RUN; n++) {
    // 1. Unplated: service first when due, then a blank plate from the gantry
    if (state === PRINTER_STATE.UNPLATED) {
      if (prints > 0 && prints % input.serviceEvery === 0) {
        await serviceByHand(input, `${prints} prints since the last service. Clean the nozzle and check the bed, then resolve.`, keyOf(input, n, 'service'));
      }
      plateId = `PL-${input.printer.machineId}-${generation}-${n}`;
      if (!(await moveGantry(input, GANTRY_OP.LOAD_PLATE, plateId, keyOf(input, n, 'load')))) {
        await serviceByHand(input, `the gantry could not set plate ${plateId}. Set it by hand, then resolve.`, keyOf(input, n, 'load-by-hand'));
      }
      if (hold) await releaseHold(hold);
      hold = null;
      state = PRINTER_STATE.IDLING;
      resume = state;
      continue;
    }

    // 2. Watch: the gateway listens, and resolves this escalation when the state changes
    const signalKey = keyOf(input, n, state);
    const seen: LTAccumulatorResult<WatchItem, WatchResolution> | null = await conditional<LTAccumulatorResult<WatchItem, WatchResolution>>(signalKey, {
      ...printerTwinRow(input, state, signalKey, plateId, state === PRINTER_STATE.RESERVED ? reservedFor : null),
      priority: 3,
      signalKey,
      accumulate: {},
      timeout: WATCH_TIMEOUT,
    });
    if (!seen) return { machineId: input.printer.machineId, state, stopped: 'cancelled' };
    if (seen.refused) return { machineId: input.printer.machineId, state, stopped: seen.reason ?? 'refused' };
    if (seen.$trigger === 'timeout') continue;

    // 3. Decide: the next state from what woke it, or from what someone else said
    const payload: Record<string, unknown> | undefined = seen.matched ? undefined : (seen as unknown as Record<string, unknown>);
    const next = nextPrinterState(state, resume, { matched: seen.matched, payload });
    if (next.state === PRINTER_STATE.RESERVED) reservedFor = String(payload?.reserved);
    if (next.state === PRINTER_STATE.UNLOADING && state === PRINTER_STATE.PRINTING) {
      hold = keyOf(input, n, 'hold');
      await holdPrinter(input.printer, holdReason(plateId), hold);
    }
    if (next.state === PRINTER_STATE.UNPLATED) {
      prints += 1;
      plateId = null;
    }
    ({ state, resume } = next);
  }

  // 4. Hand on: a fresh run, from the state this one ended in
  const next: PrinterTwinInput = { ...input, generation: generation + 1, state, resume, plateId, prints, hold };
  await DBOS.startWorkflow(printerTwinWorkflow, { workflowID: twinWorkflowId(input.printer, generation + 1) })(next);
  return { machineId: input.printer.machineId, state, next: twinWorkflowId(input.printer, generation + 1) };
}

export const printerTwinWorkflow = DBOS.registerWorkflow(printerTwin, { name: WORKFLOW.PRINTER_TWIN });
