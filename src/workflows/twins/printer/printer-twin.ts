import { DBOS } from '@dbos-inc/dbos-sdk';
import { Machines } from '@hotmeshio/long-tail';
import { conditional } from '@hotmeshio/long-tail-dbos';

import * as needActivities from '../../../activities/escalations/needs';
import * as knowledgeActivities from '../../../activities/knowledge';
import * as printFileActivities from '../../../activities/machines/printer-files';
import * as handoffActivities from '../../../activities/machines/handoff';
import * as readyActivities from '../../../activities/machines/printer-ready';
import { PRINTER_LOOKUPS, PRINT_FAILS, lookupId, refsOf, type Lookup, type LookupRef } from '../../../knowledge';
import { STEP_ONCE, proxySteps } from '../../../lib/durable';
import {
  FLEET, HARVEST_CANCELLED_CODE, OFFLINE_CODE, OUTCOME, PRINT_ABOARD, PRINTER_ACTION, PRINTER_STATE, PROCESS, ROLE, ROW_TYPE, STOP_KIND, WAIT_TIMEOUT, WORKFLOW,
  GANTRY_FAIL, GANTRY_MOVE, actionCode, isFaultAtPrinter, twinWorkflowId, type Outcome, type PrintAboard,
} from '../../../modules/constants';
import type { NeedResolution } from '../../order/order-states';
import { nextPrinterState, type PrintJob, type PrinterState, type PrinterTwinState, type PrinterWake } from './printer-states';
import { interceptNote, interceptOf, printerFormFor, type PrinterIntercept } from './printer-form';
import { facetsOf, fleetAccount, type PrinterTwinInput } from './printer-input';
import { awaitFrameHarvest } from './frame-harvest';
import { registerTwin } from '../twin-restart';
import { signBack } from '../sign-back';
import { ALARM, ALARM_ITEM, OFFLINE, PRESENCE_ITEM, RECONNECT, latestAlarm, wakeKind, type WatchWake } from '../twin-watch';

const { cancelNeedOf, resolveNeedAs, stamp } = proxySteps(needActivities);
const { stageOnPrinter, clearFromPrinter } = proxySteps(printFileActivities, STEP_ONCE);
const { openHandoff } = proxySteps(handoffActivities);
const { pinLookups } = proxySteps(knowledgeActivities);
const { announcePrinterReady } = proxySteps({ announcePrinterReady: readyActivities.announcePrinterReady });

const STATES_PER_RUN = Number(process.env.TWIN_STATES_PER_RUN ?? 50);
const IDLE_WATCH = '2d';
const ORDER_QUEUES = [ROLE.MOUNTING, ROLE.EDGING, ROLE.INSPECTING, ROLE.PRINTING];
const SERVICE_TIMEOUT = '7d';
const PROGRESS_ITEM = { key: 'progress:{jobId}:{step}', step: 25, keep: ['jobId', 'percent'] };
const COMMAND_TIMEOUT = '2m';
const PUSH_FAILED = 'push-failed';
/** How a print ends on the printer, as its watch hears it: finished, given up, or paused by an error. */
const PRINT_ENDS = { any: [{ on: ['arrived', 'withdrawn'] }, { on: 'alarm', when: { state: 'raised' } }] };

export type { PrinterTwinInput } from './printer-input';

/** A person sent the printer home from its row: it leaves the pool for servicing, with their reason. */
const sentHome = (answer: PrinterIntercept): PrinterWake =>
  ({ kind: 'trouble', code: actionCode(answer.action, answer.reason), note: interceptNote(answer) });

/** A printer with no plate asks the gantry for a blank one. */
async function awaitPlate(key: string, input: PrinterTwinInput, _twin: PrinterTwinState, lookups: LookupRef[]): Promise<PrinterWake> {
  const plated = await conditional<NeedResolution>(key, {
    role: ROLE.PLATING,
    type: ROW_TYPE.NEED,
    subtype: STOP_KIND.PLATE,
    description: `${input.serialNumber} needs plating`,
    priority: 3,
    metadata: { ...facetsOf(input), kind: STOP_KIND.PLATE, move: GANTRY_MOVE.LOAD, machineState: PRINTER_STATE.PLATING },
    formSchema: printerFormFor(PRINTER_STATE.PLATING),
    lookups,
    signalKey: key,
    timeout: WAIT_TIMEOUT.OPERATOR,
  });
  if (plated === null) return { kind: 'stop' };
  const answer = interceptOf(plated);
  if (answer) return sentHome(answer);
  if (plated && plated.outcome === OUTCOME.DONE && plated.carrierId) return { kind: 'plated', carrierId: plated.carrierId };
  if (plated && plated.atPrinter) return { kind: 'trouble', code: plated.code ?? GANTRY_FAIL.MOVE_FAILED };
  return { kind: 'again' };
}

/** A plated printer offers itself to the orders that need printing, and watches itself while it waits. */
async function awaitOrder(key: string, input: PrinterTwinInput, twin: PrinterTwinState, lookups: LookupRef[]): Promise<PrinterWake> {
  const target = Machines.targetOf({ siteId: input.siteId, fleetId: input.fleetId, machineId: input.machineId, role: ROLE.PRINTER });
  const row = Machines.machineWatch(target, { take: { alarm: ALARM_ITEM }, until: { any: [ALARM, OFFLINE] } }, `${input.serialNumber} is idling`);
  const wake = await conditional<WatchWake & Partial<PrintJob>>(key, {
    ...row,
    subtype: PRINTER_STATE.IDLING,
    metadata: {
      ...row.metadata,
      ...facetsOf(input),
      signalKey: key,
      carrierId: twin.carrierId,
    },
    formSchema: printerFormFor(PRINTER_STATE.IDLING),
    lookups,
    signalKey: key,
    accumulate: {},
    timeout: IDLE_WATCH,
  });
  const kind = wakeKind(wake);
  if (kind === 'cancelled') return { kind: 'stop' };
  if (kind === 'timeout' || !wake) return { kind: 'again' };
  const answer = interceptOf(wake);
  if (answer) return sentHome(answer);
  if (kind === 'offline') return { kind: 'offline' };
  if (kind !== 'bound') return { kind: 'trouble', code: latestAlarm(wake).code ?? kind };
  const { needId, unitId, orderId, salesOrderId, gcodeUrl, sha256, attempt } = wake;
  if (!needId || !unitId || !gcodeUrl || !sha256) return { kind: 'again' };
  return { kind: 'bound', job: { needId, unitId, orderId: orderId ?? unitId, ...(salesOrderId ? { salesOrderId } : {}), gcodeUrl, sha256, attempt: attempt ?? 1 } };
}

/** A printer that went offline keeps its plate and waits to be seen again, for as long as the grace period. */
async function awaitReconnect(key: string, input: PrinterTwinInput, twin: PrinterTwinState): Promise<PrinterWake> {
  const target = Machines.targetOf({ siteId: input.siteId, fleetId: input.fleetId, machineId: input.machineId, role: ROLE.PRINTER });
  const row = Machines.machineWatch(target, { take: { presence: PRESENCE_ITEM }, until: RECONNECT }, `${input.serialNumber} is offline`);
  const wake = await conditional<WatchWake>(key, {
    ...row,
    subtype: PRINTER_STATE.OFFLINE,
    metadata: { ...row.metadata, ...facetsOf(input), carrierId: twin.carrierId },
    signalKey: key,
    accumulate: {},
    timeout: IDLE_WATCH,
  });
  const kind = wakeKind(wake);
  if (kind === 'cancelled') return { kind: 'stop' };
  if (kind === 'online') return { kind: 'online' };
  if (kind === 'elapsed') return { kind: 'trouble', code: OFFLINE_CODE };
  return { kind: 'again' };
}

const targetOf = (input: PrinterTwinInput) => Machines.targetOf({ siteId: input.siteId, fleetId: input.fleetId, machineId: input.machineId, role: ROLE.PRINTER });

/** The print file's name on the printer's card: one per order attempt. */
const cardName = (job: PrintJob) => `${job.unitId}-${job.attempt}.gcode.3mf`;

/** The print job the gateway sends as `print.project_file`, naming the file on the printer's card. */
function printJobRow(key: string, input: PrinterTwinInput, twin: PrinterTwinState, job: PrintJob & { file: { url: string } }): handoffActivities.HandoffRow {
  return {
    role: ROLE.PRINTER,
    type: Machines.ROW_TYPE.HANDOFF,
    subtype: PRINTER_STATE.PRINTING,
    description: `${input.serialNumber} has ${job.unitId}'s print job`,
    priority: 2,
    // The twin's run, so the row reads as part of it and a restart withdraws it; no task queue, so nothing reruns.
    workflow_id: twinWorkflowId(input.machineId, input.generation ?? 0),
    workflow_type: WORKFLOW.PRINTER_TWIN,
    metadata: {
      ...facetsOf(input),
      unitId: job.unitId,
      orderId: job.orderId,
      units: [{ unitId: job.unitId, carrierId: twin.carrierId }],
      jobId: key,
      senderJobId: null,
      orderRef: job.unitId,
      fromMachine: null,
      toMachine: input.machineId,
      recipeId: 'print-file',
      recipeVersion: '1',
      process: PROCESS.PRINT,
      artifactUrl: job.file.url,
      artifactSha256: job.sha256,
      attempt: job.attempt,
    },
    signal_key: Machines.signalKeys.handoff(key, 0, 1),
    accumulate: {},
  };
}

/** Fail the order's print, or call it lost, and take its file off the printer's card. */
async function failPrint(input: PrinterTwinInput, job: PrintJob, code: string, outcome: Outcome = OUTCOME.FAILED): Promise<void> {
  await resolveNeedAs(fleetAccount(input), job.needId, { outcome, code, serialNumber: input.serialNumber });
  if (job.file) await clearFromPrinter(input.machineId, job.file.name);
}

/**
 * A person stepped in on a running print. Paused, the printer holds the print
 * and servicing decides whether it resumes. Sent home, the print stops, the
 * unit goes to automated reviewing with the person's reason, and the printer goes to servicing.
 */
async function interceptPrint(key: string, input: PrinterTwinInput, job: PrintJob, answer: PrinterIntercept): Promise<PrinterWake> {
  const code = actionCode(answer.action, answer.reason);
  const note = interceptNote(answer);
  if (answer.action === PRINTER_ACTION.PAUSE) {
    await command(`${key}-pause`, input, Machines.OP.PAUSE, {}, `${input.serialNumber} pauses ${job.unitId}`);
    return { kind: 'paused', code, job, note };
  }
  await command(`${key}-stop`, input, Machines.OP.CANCEL, { jobId: job.jobId }, `${input.serialNumber} stops ${job.unitId}`);
  await failPrint(input, job, code);
  return { kind: 'printed', ok: false, code, note };
}

/**
 * Print the order's file. The file goes onto the printer's SD card over FTPS,
 * then the print job is parked for the gateway to send as `print.project_file`,
 * and the twin watches the print until it finishes, is given up, or pauses
 * with an error. A good print keeps the order's need open until its plate is
 * harvested; a failed one ends it here. A resumed print skips straight to the watch.
 */
async function awaitPrint(key: string, input: PrinterTwinInput, twin: PrinterTwinState, lookups: LookupRef[]): Promise<PrinterWake> {
  if (!twin.job) return { kind: 'printed', ok: false };
  let job: PrintJob = twin.job;

  // 1. The file onto the printer's card
  if (!job.file) {
    const staged = await stageOnPrinter(input.machineId, job.gcodeUrl, job.sha256, cardName(job));
    if (!staged.ok) {
      await failPrint(input, job, PUSH_FAILED);
      return { kind: 'printed', ok: false, code: PUSH_FAILED };
    }
    job = { ...job, file: { name: staged.name, url: staged.url } };
  }

  // 2. The print job, sent by the gateway as print.project_file
  if (!job.jobId) {
    await openHandoff(printJobRow(key, input, twin, job as PrintJob & { file: { url: string } }));
    job = { ...job, jobId: key };
  }

  // 3. Watch the print on the printer
  const row = Machines.machineWatch(targetOf(input), { take: { alarm: ALARM_ITEM, progress: PROGRESS_ITEM }, until: PRINT_ENDS, jobId: job.jobId }, `${input.serialNumber} is printing ${job.unitId}`);
  const wake = await conditional<WatchWake>(key, {
    ...row,
    subtype: PRINTER_STATE.PRINTING,
    metadata: { ...row.metadata, ...facetsOf(input), unitId: job.unitId, orderId: job.orderId, carrierId: twin.carrierId, file: job.file?.name },
    formSchema: printerFormFor(PRINTER_STATE.PRINTING),
    lookups,
    signalKey: key,
    accumulate: {},
    timeout: input.printTimeout,
  });
  if (wake === null) return { kind: 'stop' };
  const answer = interceptOf(wake);
  if (answer) return interceptPrint(key, input, job, answer);
  const matched = wake ? wake.matched ?? '' : '';
  if (matched.includes('arrived')) return { kind: 'printed', ok: true, job };
  if (matched.includes('alarm')) return { kind: 'paused', code: latestAlarm(wake as WatchWake).code ?? 'print-error', job };
  const unsent = matched.includes('withdrawn') ? (wake as WatchWake).code : undefined;
  if (unsent) return unsentPrint(input, job, unsent);
  const code = matched.includes('withdrawn') ? latestAlarm(wake as WatchWake).code ?? 'print-failed' : 'print-timeout';
  await failPrint(input, job, code);
  return { kind: 'printed', ok: false, code };
}

/**
 * The gateway withdrew the print job before the printer took it, so nothing
 * printed and the unit asks for a printer again as the same attempt. A printer
 * that refused the job goes to servicing; one that went silent and then said
 * it does not hold the job goes back to idle (printer-states.ts).
 */
async function unsentPrint(input: PrinterTwinInput, job: PrintJob, code: string): Promise<PrinterWake> {
  await failPrint(input, job, code, OUTCOME.UNRESERVED);
  return code === Machines.HANDOFF_ERROR.DISPATCH_REFUSED ? { kind: 'printed', ok: false, code } : { kind: 'unsent', code };
}

/** Ask the printer something as a command row, and wait for its answer. */
async function command(key: string, input: PrinterTwinInput, op: string, args: Record<string, unknown>, description: string): Promise<boolean> {
  const answer = await conditional<{ accepted?: boolean }>(key, {
    ...Machines.commandRow(targetOf(input), op, args),
    description,
    signalKey: key,
    timeout: COMMAND_TIMEOUT,
  });
  return Boolean(answer && answer.accepted);
}

/**
 * A finished print waits on its plate for the gantry, which leaves a blank plate behind.
 * The harvest ends the order's printing need, so the order moves on with its plate off the printer.
 * Cancelled with an order aboard, the order goes to automated reviewing and the printer to servicing.
 */
async function awaitHarvest(key: string, input: PrinterTwinInput, twin: PrinterTwinState): Promise<PrinterWake> {
  const completedAt = await stamp();
  const harvested = await conditional<NeedResolution>(key, {
    role: ROLE.HARVESTING,
    type: ROW_TYPE.NEED,
    subtype: STOP_KIND.HARVEST,
    description: twin.unitId
      ? `${input.serialNumber} needs harvesting for ${twin.unitId}`
      : `${input.serialNumber} needs harvesting`,
    priority: 2,
    metadata: {
      ...facetsOf(input),
      ...(twin.unitId ? { unitId: twin.unitId } : {}),
      carrierId: twin.carrierId,
      ...(twin.job?.jobId ? { printJobId: twin.job.jobId } : {}),
      completedAt,
      move: GANTRY_MOVE.UNLOAD,
      kind: STOP_KIND.HARVEST,
      machineState: PRINTER_STATE.HARVESTING,
    },
    signalKey: key,
    timeout: WAIT_TIMEOUT.OPERATOR,
  });
  if (harvested === null) {
    if (!twin.unitId) return { kind: 'stop' };
    await cancelNeedOf(twin.unitId, ORDER_QUEUES);
    if (twin.job?.file) await clearFromPrinter(input.machineId, twin.job.file.name);
    return { kind: 'trouble', code: HARVEST_CANCELLED_CODE };
  }
  if (!harvested) return { kind: 'again' };
  if (harvested.outcome !== OUTCOME.DONE) return missedHarvest(input, twin, harvested);
  if (twin.job) {
    // The plate the gantry read at pick is the one on the outfeed, so the stations find the unit by it.
    const picked = harvested.pickedCarrierId ?? twin.carrierId;
    await resolveNeedAs(fleetAccount(input), twin.job.needId, {
      outcome: OUTCOME.DONE, carrierId: picked, serialNumber: input.serialNumber,
      ...(picked !== twin.carrierId ? { expectedCarrierId: twin.carrierId } : {}),
    });
    if (twin.job.file) await clearFromPrinter(input.machineId, twin.job.file.name);
  }
  return { kind: 'plated', carrierId: harvested.carrierId ?? null };
}

/**
 * A harvest the gantry could not finish. No part on the bed means the printer
 * printed on the plate's underside or not at all, and a warning about the
 * printer means the gantry could not reach it: either way the print is given
 * up and the printer needs a person. A plate the gantry picked before it failed is off
 * the bed, so the print is lost and the bare printer asks for a blank. Any
 * other failure leaves the plate aboard, and the printer asks again.
 */
async function missedHarvest(input: PrinterTwinInput, twin: PrinterTwinState, harvested: NeedResolution): Promise<PrinterWake> {
  const code = harvested.code ?? GANTRY_FAIL.MOVE_FAILED;
  if (isFaultAtPrinter(code) || harvested.atPrinter) {
    if (twin.job) await failPrint(input, twin.job, code);
    return { kind: 'trouble', code };
  }
  if (harvested.pickedCarrierId) {
    if (twin.job) await failPrint(input, twin.job, code, OUTCOME.LOST);
    return { kind: 'plated', carrierId: null };
  }
  return { kind: 'again' };
}

/** What a person says when they sign a printer back: what is aboard. Its settings ride beside it. */
type ServiceAnswer = { carrierId?: string; note?: string; print?: PrintAboard };

/**
 * A person sees to the printer and signs it back: which plate, if any, it holds,
 * and its settings as they are now (signBack). When the printer paused a print
 * with an error, they also say whether the print can carry on: resumed, it
 * continues on this printer; lost, it is stopped and the order prints again
 * elsewhere. A printer moved to another line gives its print up.
 */
async function awaitService(key: string, input: PrinterTwinInput, twin: PrinterTwinState): Promise<PrinterWake> {
  const paused = twin.job?.paused ? twin.job : null;
  const signed = await signBack<ServiceAnswer>(key, FLEET.PRINTER, input.machineId, twin.note ? { note: twin.note } : {}, ({ defaults, refusal }) => ({
    role: ROLE.PRINT_SERVICING,
    type: ROW_TYPE.SERVICE,
    subtype: PRINTER_STATE.SERVICING,
    description: `${input.serialNumber} needs servicing${refusal ? `: ${refusal}` : twin.code ? `: ${twin.code}` : ''}`,
    priority: 2,
    metadata: {
      ...facetsOf(input),
      ...(twin.unitId ? { unitId: twin.unitId } : {}),
      ...(twin.code ? { code: twin.code } : {}),
      ...(paused ? { printAboard: true, file: paused.file?.name } : {}),
      ...(refusal ? { refusal } : {}),
      carrierId: twin.carrierId,
      machineState: PRINTER_STATE.SERVICING,
    },
    envelope: { formDefaults: defaults },
    timeout: SERVICE_TIMEOUT,
  }));
  if (signed === null) return { kind: 'stop' };
  if (!signed) return { kind: 'again' };
  const { answer, change } = signed;
  if (paused && answer.print === PRINT_ABOARD.RESUME && change.line === undefined) {
    return (await command(`${key}-resume`, input, Machines.OP.RESUME, {}, `${input.serialNumber} resumes ${paused.unitId}`)) ? { kind: 'resumed' } : { kind: 'again' };
  }
  if (paused) {
    await command(`${key}-stop`, input, Machines.OP.CANCEL, { jobId: paused.jobId }, `${input.serialNumber} stops ${paused.unitId}`);
    await failPrint(input, paused, twin.code ?? 'print-lost');
  }
  return { kind: 'serviced', carrierId: answer.carrierId?.trim() || null };
}

/** A wait for one state. The refs are the lookups the generation pinned, for the rows that show the Step In form and a frame's harvest. */
type PrinterWait = (key: string, input: PrinterTwinInput, twin: PrinterTwinState, lookups: LookupRef[]) => Promise<PrinterWake>;

const WAITS: Record<PrinterState, PrinterWait> = {
  [PRINTER_STATE.PLATING]: awaitPlate,
  [PRINTER_STATE.IDLING]: awaitOrder,
  [PRINTER_STATE.PRINTING]: awaitPrint,
  [PRINTER_STATE.HARVESTING]: awaitHarvest,
  [PRINTER_STATE.SERVICING]: awaitService,
  [PRINTER_STATE.OFFLINE]: awaitReconnect,
};

/** The wait for the state the printer is in. A printer on the manual line is harvested by hand. */
const waitOf = (input: PrinterTwinInput, state: PrinterState): PrinterWait =>
  (input.plateless && state === PRINTER_STATE.HARVESTING ? awaitFrameHarvest : WAITS[state]);

/** The lists a generation pins: the Step In form's, and on the manual line why a frame fails at its harvest. */
const lookupsOf = (input: PrinterTwinInput): Lookup[] => (input.plateless ? [...PRINTER_LOOKUPS, PRINT_FAILS] : PRINTER_LOOKUPS);

/**
 * A printer's twin: one row at a time says what the printer is doing and what
 * it needs. It runs a bounded number of states, then carries on as a new run.
 * A plateless printer has no plate to wait for: it starts idle and goes back to idle.
 * Each run pins the lists its Step In form and its frame harvests read.
 */
export async function printerTwin(input: PrinterTwinInput): Promise<{ machineId: string; stopped: boolean }> {
  const generation = input.generation ?? 0;
  const id = twinWorkflowId(input.machineId, generation);
  let twin: PrinterTwinState = {
    state: input.state ?? (input.plateless ? PRINTER_STATE.IDLING : PRINTER_STATE.PLATING),
    carrierId: input.carrierId ?? null,
    job: input.job ?? null,
    unitId: input.unitId ?? null,
    code: input.code ?? null,
    note: input.note ?? null,
    ...(input.unsent ? { unsent: input.unsent } : {}),
  };
  const pins = lookupsOf(input);
  const lookups = refsOf(await pinLookups(pins.map(lookupId)), ...pins);
  for (let n = 1; n <= STATES_PER_RUN; n++) {
    const wake = await waitOf(input, twin.state)(`${id}-${n}-${twin.state}`, input, twin, lookups);
    const next = nextPrinterState(twin, wake, input.plateless);
    if (!next) return { machineId: input.machineId, stopped: true };
    // Back to idle: Long Tail logs the printer's readiness on the line (CR-16), once per return
    if (next.state === PRINTER_STATE.IDLING && twin.state !== PRINTER_STATE.IDLING) await announcePrinterReady(input.serialNumber, input.machineId);
    twin = next;
  }
  const carried: PrinterTwinInput = { ...input, ...twin, generation: generation + 1 };
  await DBOS.startWorkflow(printerTwinWorkflow, { workflowID: twinWorkflowId(input.machineId, generation + 1) })(carried);
  return { machineId: input.machineId, stopped: false };
}

export const printerTwinWorkflow = registerTwin(printerTwin, WORKFLOW.PRINTER_TWIN, ['state', 'carrierId', 'job', 'unitId', 'code', 'note', 'unsent']);
