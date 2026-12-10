import type { Server } from 'node:net';

import { Machines, type FleetDef, type MachineDef, type MachineIdent, type MachineLink } from '@hotmeshio/long-tail';

import { log } from '../../src/lib/logger';
import { BAMBU_CHANNEL, PRINTER_COMMAND, PRINT_STATE } from '../../src/fleets/printer/bambu';
import { jobOf } from '../../src/fleets/printer/bambu/protocol';
import { LOG_EVENTS } from '../../src/modules/constants';
import { AREA, PRINTER_CODE, PRINTER_FAULT } from '../../src/trials';
import type { Programs } from '../program';
import { fullReport } from './full-report';
import { serveCard, type CardTls, type StoredFile } from './printer-card';

const { QOS } = Machines;

/** `print_error` for the external spool running out (07FF-8011). */
export const RUNOUT = 134184977;
/** `err_code` for a print the printer refuses while busy. */
const BUSY_CODE = 84033544;
const BUSY_STATES: readonly string[] = [PRINT_STATE.PREPARE, PRINT_STATE.RUNNING, PRINT_STATE.PAUSE];
/** `stg_cur` before the first layer: heatbed preheating, auto bed leveling, heating hotend. */
const PREP_STAGES = [2, 1, 7];
const IDLE_STAGE = 255;
const LAYERS = 8;
/** Where each programmed fault strikes, in percent of the print. */
const STRIKE_PERCENT: Record<string, number> = { [PRINTER_FAULT.PAUSED]: 40, [PRINTER_FAULT.FILAMENT_OUT]: 50, [PRINTER_FAULT.FAILED]: 60 };
const ACK_OK = { reason: 'success', result: 'success' };
/** A P1S keeps reporting its temperatures; the mock sends them this often when nothing else changed. */
const HEARTBEAT_MS = 30_000;

export interface PrinterSettings {
  topicRoot: string;
  /** How long one print takes, preparation included. */
  cycleMs: number;
  /** The trials on the floor: a print for a trial's unit may fail as the trial says, at the trial's pace. */
  programs?: Programs;
  /** The printer's SD card over FTPS. */
  card: { port: number; code: string; tls: CardTls };
  /** Temperatures on a timer; tests turn it off. */
  heartbeats?: boolean;
}

/** A `print_error` from its written form: `07FF-8011` → 134184977. */
export function printErrorOf(code: string): number {
  const hex = code.replace('-', '');
  if (!/^[0-9A-Fa-f]{8}$/.test(hex)) throw new Error(`a printer error reads like 0300-8008, got "${code}"`);
  return parseInt(hex, 16);
}

/**
 * A Bambu P1S, as the site meets it through the bridge: its reports on
 * `.../report`, its requests on `.../request`, and the bridge's `.../bridge`
 * (1 or 0) for whether it is reachable. Its SD card takes files over FTPS. A
 * print request names a file on the card; the printer acks it, names the job,
 * heats and levels (`stg_cur`), lays its layers, and finishes. Between full
 * reports it sends only what changed. An error pauses the print until it is
 * resumed or stopped. A print for a trial's unit fails as the trial says.
 * After long-tail-mqtt-printer (src/sim/printer.ts).
 */
export class MockPrinter {
  readonly ident: MachineIdent;
  readonly card = new Map<string, StoredFile>();
  private report: Record<string, any> = { gcode_state: PRINT_STATE.IDLE, stg_cur: IDLE_STAGE, mc_percent: 0, mc_remaining_time: 0, layer_num: 0, total_layer_num: LAYERS, subtask_name: '', gcode_file: '', print_error: 0, nozzle_temper: 24, nozzle_target_temper: 0, bed_temper: 22, bed_target_temper: 0 };
  private seq = 1_000;
  private timer?: NodeJS.Timeout;
  /** The fault this print is programmed to meet, until it strikes. */
  private fault: string | null = null;
  private server?: Server;
  private work: Promise<void> = Promise.resolve();
  private beat?: NodeJS.Timeout;

  constructor(private readonly def: MachineDef, fleet: FleetDef, private readonly link: MachineLink, private readonly settings: PrinterSettings) {
    this.ident = Machines.identOf(fleet, def.machineId);
  }

  get machineId(): string {
    return this.def.machineId;
  }

  get state(): Record<string, any> {
    return { ...this.report };
  }

  /** The port the SD card is served on. */
  get cardPort(): number {
    const address = this.server?.address();
    return typeof address === 'object' && address ? address.port : this.settings.card.port;
  }

  async start(): Promise<void> {
    // 1. The SD card over FTPS
    this.server = await serveCard(this.settings.card.port, this.settings.card.tls, this.settings.card.code, this.card);

    // 2. The bridge's state, with its will, then the printer's requests
    const will = { topic: this.topic(BAMBU_CHANNEL.BRIDGE), payload: '0', retain: true };
    await this.link.connect({ clientId: Machines.clientIdOf(this.ident), will, onRestored: () => void this.publishBridge() });
    await this.link.subscribe(this.topic(BAMBU_CHANNEL.REQUEST), (msg) => this.enqueue(String(msg.payload)));
    await this.publishBridge();
    if (this.settings.heartbeats) this.beat = setInterval(() => void this.change({ nozzle_temper: this.report.nozzle_temper ?? 24, bed_temper: this.report.bed_temper ?? 22 }), HEARTBEAT_MS);
    log(LOG_EVENTS.PRINTER_ONLINE, { machineId: this.machineId, ftpsPort: this.settings.card.port });
  }

  async stop(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    if (this.beat) clearInterval(this.beat);
    this.server?.close();
    if (!this.link.connected) return;
    await this.link.publish(this.topic(BAMBU_CHANNEL.BRIDGE), '0', { qos: QOS.RELIABLE, retain: true });
    await this.link.disconnect(true);
  }

  /** Resolves when every request received so far is handled. */
  async idle(): Promise<void> {
    await this.work;
  }

  private enqueue(raw: string): void {
    this.work = this.work.then(() => this.receive(JSON.parse(raw))).catch((err) => {
      log(LOG_EVENTS.PRINTER_JOB_FAILED, { machineId: this.machineId, reason: err instanceof Error ? err.message : String(err) });
    });
  }

  private async receive(req: Record<string, any>): Promise<void> {
    if (req.pushing?.command === PRINTER_COMMAND.PUSH_ALL) {
      return this.send(fullReport({ ...this.report, sequence_id: String(this.seq++) }));
    }
    if (req.system?.command === PRINTER_COMMAND.LED_CONTROL) {
      return this.send({ system: { sequence_id: req.system.sequence_id, command: PRINTER_COMMAND.LED_CONTROL, led_node: req.system.led_node, led_mode: req.system.led_mode, ...ACK_OK } });
    }
    const p = req.print;
    if (!p) return;
    switch (p.command) {
      case PRINTER_COMMAND.PROJECT_FILE: return this.startPrint(p);
      case PRINTER_COMMAND.PAUSE:
        await this.ack(p);
        return this.change({ gcode_state: PRINT_STATE.PAUSE });
      case PRINTER_COMMAND.RESUME:
        await this.ack(p);
        return this.change({ gcode_state: PRINT_STATE.RUNNING, print_error: 0 });
      case PRINTER_COMMAND.STOP:
        await this.ack(p);
        if (this.timer) clearInterval(this.timer);
        log(LOG_EVENTS.PRINTER_JOB_FAILED, { machineId: this.machineId, job: this.report.subtask_name, reason: 'stopped' });
        return this.change({ gcode_state: PRINT_STATE.FAILED, stg_cur: IDLE_STAGE, print_error: 0 });
      case PRINTER_COMMAND.PRINT_SPEED:
        await this.ack(p);
        return this.change({ spd_lvl: Number(p.param) });
      default:
        return undefined;
    }
  }

  private async startPrint(p: Record<string, any>): Promise<void> {
    // 1. Busy, or the file is not on the card: refused
    const refuse = (fields: Record<string, unknown>) => this.send({ print: { sequence_id: p.sequence_id, command: p.command, param: p.param, ...fields } });
    if (BUSY_STATES.includes(this.report.gcode_state)) return refuse({ err_code: BUSY_CODE });
    const name = String(p.url ?? '').split('/').pop() ?? '';
    if (!this.card.has(name)) return refuse({ result: 'fail', reason: `${name} is not on the SD card` });

    // 2. Accepted: the job is named first, while the state still shows the last job's end
    await this.ack(p);
    log(LOG_EVENTS.PRINTER_JOB_QUEUED, { machineId: this.machineId, job: p.subtask_name, file: name });
    await this.change({ subtask_name: p.subtask_name, gcode_file: name });
    const unitId = jobOf(p.subtask_name)?.unitId ?? null;
    const { programs } = this.settings;
    this.fault = programs && unitId ? programs.strike(AREA.PRINTER, { unitId, attempt: programs.next(AREA.PRINTER, unitId) }) : null;
    const pace = programs?.pace(unitId);
    const cycleMs = pace ? pace.printSeconds * 1000 : this.settings.cycleMs;
    const prep = PREP_STAGES.filter((stage) => stage !== 1 || p.bed_levelling !== false);
    const tickMs = Math.max(20, Math.round(cycleMs / (PREP_STAGES.length + LAYERS)));
    const minutesLeft = (layers: number) => Math.ceil((layers * tickMs) / 60_000);
    await this.change({ gcode_state: PRINT_STATE.RUNNING, stg_cur: prep.shift(), mc_percent: 0, mc_remaining_time: minutesLeft(LAYERS), layer_num: 0, total_layer_num: LAYERS, print_error: 0 });

    // 3. Heat, level, then lay the layers; an error pauses the print where it strikes
    let layer = 0;
    if (this.timer) clearInterval(this.timer);
    this.timer = setInterval(() => {
      if (this.report.gcode_state !== PRINT_STATE.RUNNING) return;
      if (prep.length) return void this.change({ stg_cur: prep.shift() });
      const percent = Math.round(((layer + 1) / LAYERS) * 100);
      const fault = this.faultAt(percent);
      if (fault === PRINTER_FAULT.FAILED) return void this.fail();
      if (fault) return void this.raise(printErrorOf(fault === PRINTER_FAULT.FILAMENT_OUT ? PRINTER_CODE.FILAMENT_OUT : PRINTER_CODE.NOZZLE_TEMPERATURE));
      layer += 1;
      if (layer >= LAYERS) return void this.finish();
      void this.change({ stg_cur: 0, mc_percent: percent, mc_remaining_time: minutesLeft(LAYERS - layer), layer_num: layer });
    }, tickMs);
  }

  /** The programmed fault, once, when the print reaches its percent. */
  private faultAt(percent: number): string | null {
    const fault = this.fault;
    if (!fault || percent < (STRIKE_PERCENT[fault] ?? 0)) return null;
    this.fault = null;
    return fault;
  }

  /** The print fails where it stands. */
  private async fail(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    log(LOG_EVENTS.PRINTER_JOB_FAILED, { machineId: this.machineId, job: this.report.subtask_name, reason: PRINTER_FAULT.FAILED });
    await this.change({ gcode_state: PRINT_STATE.FAILED, stg_cur: IDLE_STAGE, print_error: 0 });
  }

  private async raise(error: number): Promise<void> {
    log(LOG_EVENTS.PRINTER_JOB_FAILED, { machineId: this.machineId, job: this.report.subtask_name, printError: error, state: PRINT_STATE.PAUSE });
    await this.change({ gcode_state: PRINT_STATE.PAUSE, print_error: error });
  }

  private async finish(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.change({ gcode_state: PRINT_STATE.FINISH, stg_cur: IDLE_STAGE, mc_percent: 100, mc_remaining_time: 0, layer_num: LAYERS });
    log(LOG_EVENTS.PRINTER_JOB_DONE, { machineId: this.machineId, job: this.report.subtask_name });
  }

  private ack(p: Record<string, any>): Promise<void> {
    return this.send({ print: { sequence_id: p.sequence_id, command: p.command, param: p.param ?? '', ...ACK_OK } });
  }

  /** A partial push_status: only the fields that changed. */
  private change(fields: Record<string, unknown>): Promise<void> {
    Object.assign(this.report, fields);
    return this.send({ print: { ...fields, command: PRINTER_COMMAND.PUSH_STATUS, msg: 1, sequence_id: String(this.seq++) } });
  }

  /** The bridge carries a printer's reports at QoS 0. */
  private async send(body: Record<string, unknown>): Promise<void> {
    if (!this.link.connected) return;
    await this.link.publish(this.topic(BAMBU_CHANNEL.REPORT), JSON.stringify(body), { qos: QOS.BEST_EFFORT, retain: false });
  }

  private publishBridge(): Promise<void> {
    return this.link.publish(this.topic(BAMBU_CHANNEL.BRIDGE), '1', { qos: QOS.RELIABLE, retain: true });
  }

  private topic(channel: string): string {
    return Machines.machineTopic(this.settings.topicRoot, this.ident, channel);
  }
}
