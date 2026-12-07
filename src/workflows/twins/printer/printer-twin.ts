import { DBOS } from '@dbos-inc/dbos-sdk';
import { Machines } from '@hotmeshio/long-tail';
import { conditional } from '@hotmeshio/long-tail-dbos';

import * as needActivities from '../../../activities/escalations/needs';
import * as printFileActivities from '../../../activities/machines/printer-files';
import * as printJobActivities from '../../../activities/machines/print-job';
import { STEP_ONCE, proxySteps } from '../../../lib/durable';
import {
  HARVEST_CANCELLED_CODE, OFFLINE_CODE, OUTCOME, PRINT_ABOARD, PRINTER_STATE, PROCESS, ROLE, ROW_TYPE, STOP_KIND, WAIT_TIMEOUT, WORKFLOW, twinWorkflowId,
  type PrintAboard,
} from '../../../modules/constants';
import type { NeedResolution } from '../../order/order-states';
import { nextPrinterState, type PrintJob, type PrinterState, type PrinterTwinState, type PrinterWake } from './printer-states';
import { registerTwin } from '../twin-restart';
import { ALARM, ALARM_ITEM, OFFLINE, PRESENCE_ITEM, RECONNECT, latestAlarm, wakeKind, type WatchWake } from '../twin-watch';

const { cancelNeedOf, resolveNeedAs, stamp } = proxySteps(needActivities);
const { stageOnPrinter, clearFromPrinter } = proxySteps(printFileActivities, STEP_ONCE);
const { openPrintJob } = proxySteps(printJobActivities);

const STATES_PER_RUN = Number(process.env.TWIN_STATES_PER_RUN ?? 50);
const IDLE_WATCH = '2d';
const ORDER_QUEUES = [ROLE.EDGING, ROLE.MOUNTING, ROLE.INSPECTING, ROLE.PRINTING];
const SERVICE_TIMEOUT = '7d';
const PROGRESS_ITEM = { key: 'progress:{jobId}:{step}', step: 25, keep: ['jobId', 'percent'] };
const COMMAND_TIMEOUT = '2m';
const PUSH_FAILED = 'push-failed';
/** How a print ends on the printer, as its watch hears it: finished, given up, or paused by an error. */
const PRINT_ENDS = { any: [{ on: ['arrived', 'withdrawn'] }, { on: 'alarm', when: { state: 'raised' } }] };

export interface PrinterTwinInput {
  siteId: string;
  fleetId: string;
  machineId: string;
  serialNumber: string;
  printerModel: string;
  filament: string;
  position: number;
  printTimeout: string;
  generation?: number;
  state?: PrinterState;
  plateSerial?: string | null;
  job?: PrintJob | null;
  orderId?: string | null;
  code?: string | null;
}

const facetsOf = (input: PrinterTwinInput) => ({
  siteId: input.siteId,
  fleetId: input.fleetId,
  machineId: input.machineId,
  serialNumber: input.serialNumber,
  position: input.position,
});

/** A printer with no plate asks the gantry for a blank one. */
async function awaitPlate(key: string, input: PrinterTwinInput): Promise<PrinterWake> {
  const plated = await conditional<NeedResolution>(key, {
    role: ROLE.PLATING,
    type: ROW_TYPE.NEED,
    subtype: STOP_KIND.PLATE,
    description: `Printer ${input.serialNumber} needs a blank plate.`,
    priority: 3,
    metadata: { ...facetsOf(input), kind: STOP_KIND.PLATE, reload: true, machineState: PRINTER_STATE.PLATING },
    signalKey: key,
    timeout: WAIT_TIMEOUT.OPERATOR,
  });
  if (plated === null) return { kind: 'stop' };
  if (plated && plated.outcome === OUTCOME.DONE && plated.plateSerial) return { kind: 'plated', plateSerial: plated.plateSerial };
  return { kind: 'again' };
}

/** A plated printer offers itself to the orders that need printing, and watches itself while it waits. */
async function awaitOrder(key: string, input: PrinterTwinInput, twin: PrinterTwinState): Promise<PrinterWake> {
  const target = Machines.targetOf({ siteId: input.siteId, fleetId: input.fleetId, machineId: input.machineId, role: ROLE.PRINTERS });
  const row = Machines.machineWatch(target, { take: { alarm: ALARM_ITEM }, until: { any: [ALARM, OFFLINE] } }, `Printer ${input.serialNumber} is idle with a blank plate.`);
  const wake = await conditional<WatchWake & Partial<PrintJob>>(key, {
    ...row,
    subtype: PRINTER_STATE.IDLING,
    metadata: {
      ...row.metadata,
      ...facetsOf(input),
      signalKey: key,
      printerModel: input.printerModel,
      filament: input.filament,
      plateSerial: twin.plateSerial,
    },
    signalKey: key,
    accumulate: {},
    timeout: IDLE_WATCH,
  });
  const kind = wakeKind(wake);
  if (kind === 'cancelled') return { kind: 'stop' };
  if (kind === 'timeout' || !wake) return { kind: 'again' };
  if (kind === 'offline') return { kind: 'offline' };
  if (kind !== 'bound') return { kind: 'trouble', code: latestAlarm(wake).code ?? kind };
  const { needId, orderId, gcodeUrl, sha256, attempt } = wake;
  if (!needId || !orderId || !gcodeUrl || !sha256) return { kind: 'again' };
  return { kind: 'bound', job: { needId, orderId, gcodeUrl, sha256, attempt: attempt ?? 1 } };
}

/** A printer that went offline keeps its plate and waits to be seen again, for as long as the grace period. */
async function awaitReconnect(key: string, input: PrinterTwinInput, twin: PrinterTwinState): Promise<PrinterWake> {
  const target = Machines.targetOf({ siteId: input.siteId, fleetId: input.fleetId, machineId: input.machineId, role: ROLE.PRINTERS });
  const row = Machines.machineWatch(target, { take: { presence: PRESENCE_ITEM }, until: RECONNECT }, `Printer ${input.serialNumber} is offline.`);
  const wake = await conditional<WatchWake>(key, {
    ...row,
    subtype: PRINTER_STATE.OFFLINE,
    metadata: { ...row.metadata, ...facetsOf(input), plateSerial: twin.plateSerial },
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

const fleetAccount = (input: PrinterTwinInput) => Machines.controllerName(input.siteId, input.fleetId);
const targetOf = (input: PrinterTwinInput) => Machines.targetOf({ siteId: input.siteId, fleetId: input.fleetId, machineId: input.machineId, role: ROLE.PRINTERS });

/** The print file's name on the printer's card: one per order attempt. */
const cardName = (job: PrintJob) => `${job.orderId}-${job.attempt}.gcode.3mf`;

/** The print job the gateway sends as `print.project_file`, naming the file on the printer's card. */
function printJobRow(key: string, input: PrinterTwinInput, twin: PrinterTwinState, job: PrintJob & { file: { url: string } }): printJobActivities.PrintJobRow {
  return {
    role: ROLE.PRINTERS,
    type: Machines.ROW_TYPE.HANDOFF,
    subtype: PRINTER_STATE.PRINTING,
    description: `Printer ${input.serialNumber} prints order ${job.orderId}.`,
    priority: 2,
    metadata: {
      ...facetsOf(input),
      orderId: job.orderId,
      units: [{ unitId: job.orderId, carrierId: twin.plateSerial }],
      jobId: key,
      senderJobId: null,
      orderRef: job.orderId,
      fromMachine: null,
      toMachine: input.machineId,
      recipeId: 'print-file',
      recipeVersion: '1',
      process: PROCESS.PRINT,
      artifactUrl: job.file.url,
      artifactSha256: job.sha256,
      attempt: job.attempt,
      watch: { take: { progress: PROGRESS_ITEM }, aggregate: { percent: { from: 'progress.percent', reduce: 'latest' } } },
    },
    signal_key: Machines.signalKeys.handoff(key, 0, 1),
    accumulate: {},
  };
}

/** Fail the order's print and take its file off the printer's card. */
async function failPrint(input: PrinterTwinInput, job: PrintJob, code: string): Promise<void> {
  await resolveNeedAs(fleetAccount(input), job.needId, { outcome: OUTCOME.FAILED, code, serialNumber: input.serialNumber });
  if (job.file) await clearFromPrinter(input.machineId, job.file.name);
}

/**
 * Print the order's file. The file goes onto the printer's SD card over FTPS,
 * then the print job is parked for the gateway to send as `print.project_file`,
 * and the twin watches the print until it finishes, is given up, or pauses
 * with an error. A good print keeps the order's need open until its plate is
 * harvested; a failed one ends it here. A resumed print skips straight to the watch.
 */
async function awaitPrint(key: string, input: PrinterTwinInput, twin: PrinterTwinState): Promise<PrinterWake> {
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
    await openPrintJob(printJobRow(key, input, twin, job as PrintJob & { file: { url: string } }));
    job = { ...job, jobId: key };
  }

  // 3. Watch the print on the printer
  const row = Machines.machineWatch(targetOf(input), { take: { alarm: ALARM_ITEM, progress: PROGRESS_ITEM }, until: PRINT_ENDS, jobId: job.jobId }, `Printer ${input.serialNumber} prints order ${job.orderId}.`);
  const wake = await conditional<WatchWake>(key, {
    ...row,
    subtype: PRINTER_STATE.PRINTING,
    metadata: { ...row.metadata, ...facetsOf(input), orderId: job.orderId, plateSerial: twin.plateSerial, file: job.file?.name },
    signalKey: key,
    accumulate: {},
    timeout: input.printTimeout,
  });
  if (wake === null) return { kind: 'stop' };
  const matched = wake ? wake.matched ?? '' : '';
  if (matched.includes('arrived')) return { kind: 'printed', ok: true, job };
  if (matched.includes('alarm')) return { kind: 'paused', code: latestAlarm(wake as WatchWake).code ?? 'print-error', job };
  const code = matched.includes('withdrawn') ? latestAlarm(wake as WatchWake).code ?? 'print-failed' : 'print-timeout';
  await failPrint(input, job, code);
  return { kind: 'printed', ok: false, code };
}

/** Ask the printer something as a command row, and wait for its answer. */
async function command(key: string, input: PrinterTwinInput, op: string, args: Record<string, unknown> = {}): Promise<boolean> {
  const answer = await conditional<{ accepted?: boolean }>(key, {
    ...Machines.commandRow(targetOf(input), op, args),
    signalKey: key,
    timeout: COMMAND_TIMEOUT,
  });
  return Boolean(answer && answer.accepted);
}

/**
 * A finished print waits on its plate for the gantry, which leaves a blank plate behind.
 * The harvest ends the order's printing need, so the order moves on with its plate off the printer.
 * Cancelled with an order aboard, the order goes to reviewing and the printer to servicing.
 */
async function awaitHarvest(key: string, input: PrinterTwinInput, twin: PrinterTwinState): Promise<PrinterWake> {
  const completedAt = await stamp();
  const harvested = await conditional<NeedResolution>(key, {
    role: ROLE.HARVESTING,
    type: ROW_TYPE.NEED,
    subtype: STOP_KIND.HARVEST,
    description: twin.orderId
      ? `Printer ${input.serialNumber} holds the finished plate of order ${twin.orderId}.`
      : `Printer ${input.serialNumber} holds a finished plate.`,
    priority: 2,
    metadata: {
      ...facetsOf(input),
      ...(twin.orderId ? { orderId: twin.orderId } : {}),
      plateSerial: twin.plateSerial,
      completedAt,
      reload: true,
      kind: STOP_KIND.HARVEST,
      machineState: PRINTER_STATE.HARVESTING,
    },
    signalKey: key,
    timeout: WAIT_TIMEOUT.OPERATOR,
  });
  if (harvested === null) {
    if (!twin.orderId) return { kind: 'stop' };
    await cancelNeedOf(twin.orderId, ORDER_QUEUES);
    if (twin.job?.file) await clearFromPrinter(input.machineId, twin.job.file.name);
    return { kind: 'trouble', code: HARVEST_CANCELLED_CODE };
  }
  if (!harvested || harvested.outcome !== OUTCOME.DONE) return { kind: 'again' };
  if (twin.job) {
    await resolveNeedAs(fleetAccount(input), twin.job.needId, {
      outcome: OUTCOME.DONE, plateSerial: twin.plateSerial, serialNumber: input.serialNumber,
    });
    if (twin.job.file) await clearFromPrinter(input.machineId, twin.job.file.name);
  }
  return { kind: 'plated', plateSerial: harvested.plateSerial ?? null };
}

/**
 * A person sees to the printer and says which plate, if any, it holds. When the
 * printer paused a print with an error, they also say whether the print can
 * carry on: resumed, it continues on this printer; lost, it is stopped and the
 * order prints again elsewhere.
 */
async function awaitService(key: string, input: PrinterTwinInput, twin: PrinterTwinState): Promise<PrinterWake> {
  const paused = twin.job?.paused ? twin.job : null;
  const serviced = await conditional<{ plateSerial?: string; note?: string; print?: PrintAboard }>(key, {
    role: ROLE.PRINT_SERVICING,
    type: ROW_TYPE.SERVICE,
    subtype: PRINTER_STATE.SERVICING,
    description: twin.code ? `Printer ${input.serialNumber} needs service: ${twin.code}.` : `Printer ${input.serialNumber} needs service.`,
    priority: 2,
    metadata: {
      ...facetsOf(input),
      ...(twin.orderId ? { orderId: twin.orderId } : {}),
      ...(twin.code ? { code: twin.code } : {}),
      ...(paused ? { printAboard: true, file: paused.file?.name } : {}),
      plateSerial: twin.plateSerial,
      machineState: PRINTER_STATE.SERVICING,
    },
    signalKey: key,
    timeout: SERVICE_TIMEOUT,
  });
  if (serviced === null) return { kind: 'stop' };
  if (!serviced) return { kind: 'again' };
  if (paused && serviced.print === PRINT_ABOARD.RESUME) {
    return (await command(`${key}-resume`, input, Machines.OP.RESUME)) ? { kind: 'resumed' } : { kind: 'again' };
  }
  if (paused) {
    await command(`${key}-stop`, input, Machines.OP.CANCEL, { jobId: paused.jobId });
    await failPrint(input, paused, twin.code ?? 'print-lost');
  }
  return { kind: 'serviced', plateSerial: serviced.plateSerial?.trim() || null };
}

const WAITS: Record<PrinterState, (key: string, input: PrinterTwinInput, twin: PrinterTwinState) => Promise<PrinterWake>> = {
  [PRINTER_STATE.PLATING]: awaitPlate,
  [PRINTER_STATE.IDLING]: awaitOrder,
  [PRINTER_STATE.PRINTING]: awaitPrint,
  [PRINTER_STATE.HARVESTING]: awaitHarvest,
  [PRINTER_STATE.SERVICING]: awaitService,
  [PRINTER_STATE.OFFLINE]: awaitReconnect,
};

/**
 * A printer's twin: one row at a time says what the printer is doing and what
 * it needs. It runs a bounded number of states, then carries on as a new run.
 */
export async function printerTwin(input: PrinterTwinInput): Promise<{ machineId: string; stopped: boolean }> {
  const generation = input.generation ?? 0;
  const id = twinWorkflowId(input.machineId, generation);
  let twin: PrinterTwinState = {
    state: input.state ?? PRINTER_STATE.PLATING,
    plateSerial: input.plateSerial ?? null,
    job: input.job ?? null,
    orderId: input.orderId ?? null,
    code: input.code ?? null,
  };
  for (let n = 1; n <= STATES_PER_RUN; n++) {
    const wake = await WAITS[twin.state](`${id}-${n}-${twin.state}`, input, twin);
    const next = nextPrinterState(twin, wake);
    if (!next) return { machineId: input.machineId, stopped: true };
    twin = next;
  }
  const carried: PrinterTwinInput = { ...input, ...twin, generation: generation + 1 };
  await DBOS.startWorkflow(printerTwinWorkflow, { workflowID: twinWorkflowId(input.machineId, generation + 1) })(carried);
  return { machineId: input.machineId, stopped: false };
}

export const printerTwinWorkflow = registerTwin(printerTwin, WORKFLOW.PRINTER_TWIN, ['state', 'plateSerial', 'job', 'orderId', 'code']);
