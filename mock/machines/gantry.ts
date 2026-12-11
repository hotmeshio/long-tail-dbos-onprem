import { randomBytes, randomUUID } from 'node:crypto';

import { Machines, type FleetDef, type MachineDef, type MachineLink } from '@hotmeshio/long-tail';

import {
  ACK_RESULT, COMMUNICATION, DEPARTURE, EXECUTION_STATUS, HEARTBEAT_SECONDS, MACHINE_STATE, MESSAGE, PLC_CONNECTION, PROCESS_OUTCOME,
  REASON_CODE, SAFETY_STATE, SEVERITY, SPEC_CHANNEL, STATE_MODEL, STATUS_REASON, UNIT_MODE, specTopic, stationMessage, type StationScope,
} from '../../src/fleets/spec';
import { GANTRY_DEFECT, GANTRY_DEFECT_CATALOG, GANTRY_EVENT_CATALOG } from '../../src/fleets/gantry/catalog';
import { log } from '../../src/lib/logger';
import { GANTRY_EVENT, GANTRY_FAIL, GANTRY_MOVE, LOG_EVENTS } from '../../src/modules/constants';
import { AREA, GANTRY_ALARM_CODE, GANTRY_FAULT } from '../../src/trials';
import type { Floor } from '../floor';
import type { Programs } from '../program';
import { sleep } from './machine';

const STATE_REASON_CATALOG = 'gantry-1';
const ALARM_CATALOG_VERSION = '1';

const { QOS } = Machines;
const PLATE_PREFIX = 'PL-';

export interface GantrySettings {
  topicRoot: string;
  timezone: string;
  /** How long one action takes. */
  cycleMs: number;
  /** connection_status and ready_for_work on a timer; tests turn it off. */
  heartbeats: boolean;
  /** The trials on the floor: a move for a trial's unit may go wrong as the trial says, at the trial's pace. */
  programs?: Programs;
  /** The serial of the next blank plate. */
  mintPlate?: () => string;
}

/** One action as the site sent it in `process_job_create`. */
interface Action {
  messageId: string;
  jobId: string;
  action: string;
  printer: string;
  productId: string;
  workOrderId: string;
  expected: string | null;
  recipeId: string | null;
  recipeVersion: string | null;
  /** The fault the trial programs for this move, if any. */
  fault: string | null;
}

const mintPlate = () => `${PLATE_PREFIX}${randomBytes(3).toString('hex').toUpperCase()}`;

/**
 * The gantry over the printer row, speaking the line spec one action at a
 * time. It says `ready_for_work` when it is free, takes one
 * `process_job_create`, acknowledges it, and reports the plate it read at
 * pick, each event (the blank plate is seated before the printed one goes to
 * the outfeed), the end with the plate it seated, and the printed plate's exit.
 * A repeated job gets its stored acknowledgement again and nothing moves twice.
 * A move for a trial's unit goes wrong as the trial says.
 */
export class MockGantry {
  private readonly scope: StationScope;
  private readonly acks = new Map<string, Record<string, unknown>>();
  private connectionId = randomUUID();
  private work: Promise<void> = Promise.resolve();
  private busy = 0;
  private at: string | null = null;
  private beat?: NodeJS.Timeout;

  constructor(private readonly def: MachineDef, fleet: FleetDef, private readonly link: MachineLink, private readonly settings: GantrySettings, private readonly floor: Floor) {
    this.scope = { siteId: fleet.siteId, lineId: fleet.fleetId, machineId: def.address ?? def.machineId, timezone: settings.timezone, stationId: def.machineId, recipeId: null };
  }

  get machineId(): string {
    return this.def.machineId;
  }

  /** The printer it last stopped over. */
  get position(): string | null {
    return this.at;
  }

  async start(): Promise<void> {
    // 1. Connect with a Last Will, so a lost link reads as offline
    this.connectionId = randomUUID();
    const will = { topic: this.topic(SPEC_CHANNEL.TELEMETRY), payload: JSON.stringify(this.connection(STATUS_REASON.LWT)), retain: true };
    const clientId = `${this.scope.siteId}-${this.scope.lineId}-${this.scope.machineId}`;
    await this.link.connect({ clientId, will, onRestored: () => void this.birth() });

    // 2. Take the site's commands, say it is here, and say it is free
    await this.link.subscribe(this.topic(SPEC_CHANNEL.COMMANDS), (msg) => this.command(msg.payload));
    await this.birth();
    if (this.settings.heartbeats) this.beat = setInterval(() => void this.heartbeat(), HEARTBEAT_SECONDS * 1000);
    log(LOG_EVENTS.GANTRY_ONLINE, { machineId: this.def.machineId, address: this.scope.machineId });
  }

  async stop(): Promise<void> {
    clearInterval(this.beat);
    if (!this.link.connected) return;
    await this.status(STATUS_REASON.GRACEFUL_SHUTDOWN);
    await this.link.disconnect(true);
  }

  /** Resolves when every action taken so far is done. */
  async idle(): Promise<void> {
    await this.work;
  }

  private topic(channel: string): string {
    return specTopic(this.settings.topicRoot, { siteId: this.scope.siteId, lineId: this.scope.lineId, address: this.scope.machineId }, channel);
  }

  private connection(reason: string): Record<string, unknown> {
    const lwt = reason === STATUS_REASON.LWT;
    const online = reason === STATUS_REASON.BIRTH || reason === STATUS_REASON.HEARTBEAT;
    const plc = lwt ? PLC_CONNECTION.UNKNOWN : online ? PLC_CONNECTION.CONNECTED : PLC_CONNECTION.DISCONNECTED;
    return stationMessage(MESSAGE.CONNECTION_STATUS, this.scope, { messageId: randomUUID(), at: lwt ? null : new Date() }, {
      connection_id: this.connectionId,
      communication_state: online ? COMMUNICATION.ONLINE : COMMUNICATION.OFFLINE,
      status_reason: reason,
      plc_connection_state: plc,
      ...(lwt ? { prepared_at: new Date().toISOString() } : {}),
    });
  }

  private async status(reason: string): Promise<void> {
    if (!this.link.connected) return;
    await this.link.publish(this.topic(SPEC_CHANNEL.TELEMETRY), JSON.stringify(this.connection(reason)), { qos: QOS.RELIABLE, retain: true });
  }

  /** After every connect: BIRTH, then ready when idle. */
  private async birth(): Promise<void> {
    await this.status(STATUS_REASON.BIRTH);
    if (!this.busy) await this.ready();
  }

  /** A heartbeat; an idle gantry says again that it is ready, so a site that missed it still sends work. */
  private async heartbeat(): Promise<void> {
    await this.status(STATUS_REASON.HEARTBEAT);
    if (!this.busy) await this.ready();
  }

  /** Publish one event; every event carries `carrier_id`, null when it concerns no plate. Resolves with its message id. */
  private async event(name: string, fields: Record<string, unknown>, payload: Record<string, unknown> = {}, respondingTo: string | null = null, recipeId: string | null = null): Promise<string> {
    const messageId = randomUUID();
    const message = stationMessage(name, { ...this.scope, recipeId }, { messageId, at: new Date(), respondingTo }, { carrier_id: null, ...fields }, payload);
    if (this.link.connected) await this.link.publish(this.topic(SPEC_CHANNEL.EVENTS), JSON.stringify(message), { qos: QOS.RELIABLE, retain: false });
    return messageId;
  }

  private ready(): Promise<string> {
    return this.event(MESSAGE.READY_FOR_WORK, {});
  }

  private state(from: string, to: string, reason: string): Promise<string> {
    return this.event(MESSAGE.MACHINE_STATE_CHANGE, {
      state_model: STATE_MODEL,
      unit_mode_previous: UNIT_MODE.PRODUCE,
      unit_mode_current: UNIT_MODE.PRODUCE,
      state_previous: from,
      state_current: to,
      safety_state: SAFETY_STATE.NORMAL,
      state_reason_code: reason,
      reason_catalog_version: STATE_REASON_CATALOG,
      state_start_ts: new Date().toISOString(),
    });
  }

  private command(payload: string): void {
    let msg: Record<string, any>;
    try {
      msg = JSON.parse(payload);
    } catch {
      return;
    }
    if (msg?.message_name !== MESSAGE.PROCESS_JOB_CREATE) return;
    const stored = this.acks.get(String(msg.message_id));
    if (stored) {
      void this.event(MESSAGE.PROCESS_JOB_CREATE_ACK, stored, {}, String(msg.message_id));
      return;
    }
    const parameters = msg.recipe?.process_parameters ?? {};
    const unit = Array.isArray(msg.units) ? msg.units[0] ?? {} : {};
    const move = String(parameters.action ?? '');
    const productId = String(unit.product_id ?? '');
    const action: Action = {
      messageId: String(msg.message_id), jobId: String(msg.process_job_id ?? ''),
      action: move, printer: String(parameters.target_machine_id ?? ''),
      productId, workOrderId: String(unit.work_order_id ?? ''), expected: unit.carrier_id ?? null,
      recipeId: msg.recipe?.recipe_id ?? null, recipeVersion: msg.recipe?.recipe_version ?? null,
      fault: this.programmed(move, productId),
    };
    const reason = this.refusal(action);
    const ack = {
      result: reason ? ACK_RESULT.REJECTED : ACK_RESULT.ACCEPTED, reason_code: reason,
      detail: reason ? `${action.action || 'the action'} at ${action.printer || 'no printer'} turned down` : `${action.action} at ${action.printer} saved`,
      process_job_id: action.jobId,
    };
    this.acks.set(action.messageId, ack);
    void this.event(MESSAGE.PROCESS_JOB_CREATE_ACK, ack, {}, action.messageId);
    if (reason) {
      log(LOG_EVENTS.GANTRY_MOVE_FAILED, { action: action.action, printer: action.printer, reason });
      return;
    }
    this.busy += 1;
    this.work = this.work.then(() => this.run(action)).catch((err) => {
      log(LOG_EVENTS.GANTRY_MOVE_FAILED, { action: action.action, printer: action.printer, reason: err instanceof Error ? err.message : String(err) });
    }).finally(() => this.release());
  }

  /** The fault a trial programs for a pickup of its unit; a load picks nothing up and runs clean. */
  private programmed(move: string, unitId: string): string | null {
    const { programs } = this.settings;
    if (!programs || move === GANTRY_MOVE.LOAD || !programs.of(unitId)) return null;
    return programs.strike(AREA.GANTRY, { unitId, attempt: programs.next(AREA.GANTRY, unitId) });
  }

  /** Why an action is turned down; null when it is taken. */
  private refusal(action: Action): string | null {
    const picks = action.action !== GANTRY_MOVE.LOAD;
    if (!Object.values(GANTRY_MOVE).includes(action.action as never) || !action.printer || !action.jobId || (picks && !action.expected)) return REASON_CODE.INVALID_PAYLOAD;
    return action.fault === GANTRY_FAULT.REFUSED ? REASON_CODE.INVALID_PAYLOAD : null;
  }

  /** The plate read at pick: the one expected, unless the trial has this pickup misread. */
  private read(action: Action): string {
    return action.fault === GANTRY_FAULT.WRONG_TRAY ? (this.settings.mintPlate ?? mintPlate)() : action.expected!;
  }

  /** A jam mid-move: the alarm, the started action's end as FAILED, then the clear, so the action fails. */
  private async jam(action: Action, carrierId: string | null, end: () => Promise<unknown>): Promise<void> {
    const fields = {
      alarm_uuid: randomUUID(), alarm_code: GANTRY_ALARM_CODE, alarm_catalog_version: ALARM_CATALOG_VERSION, severity: SEVERITY.CRITICAL,
      message: `Gantry jammed at ${action.printer}`, caused_stop: true, carrier_id: carrierId,
    };
    const raisedAt = new Date().toISOString();
    await this.event(MESSAGE.ALARM_OCCURRED, { ...fields, active: true });
    await end();
    await this.event(MESSAGE.ALARM_CLEARED, { ...fields, active: false, cleared_ts: new Date().toISOString(), triggered_ts: raisedAt, ack_ts: null, downtime_event_id: null });
  }

  private async run(action: Action): Promise<void> {
    const { action: move, printer, jobId, productId, workOrderId, recipeId, recipeVersion } = action;
    const picks = move !== GANTRY_MOVE.LOAD;
    const places = move !== GANTRY_MOVE.UNLOAD;
    const unit = { process_job_id: jobId, product_id: productId };
    const steps = (picks ? 2 : 0) + (places ? 1 : 0);
    const pace = this.settings.programs?.pace(productId);
    const step = (pace ? pace.gantrySeconds * 1000 : this.settings.cycleMs) / Math.max(1, steps);
    const startTs = new Date();
    const timing = () => {
      const stop = new Date();
      return { start_ts: startTs.toISOString(), stop_ts: stop.toISOString(), duration_sec: Number(((stop.getTime() - startTs.getTime()) / 1000).toFixed(1)) };
    };
    log(LOG_EVENTS.GANTRY_MOVE_STARTED, { action: move, printer });

    // 1. Out to the printer; the plate is identified at pick, and a bare bed gives nothing to read
    const picked = picks && action.fault !== GANTRY_FAULT.EMPTY_BED ? this.read(action) : null;
    await this.state(MACHINE_STATE.IDLE, MACHINE_STATE.EXECUTE, move);
    await this.event(MESSAGE.PROCESS_START, { ...unit, carrier_id: picked, recipe_version: recipeVersion }, {}, null, recipeId);
    if (action.fault === GANTRY_FAULT.ALARM) {
      await sleep(step);
      this.at = printer;
      await this.jam(action, picked, () => this.event(MESSAGE.PROCESS_END, {
        ...unit, carrier_id: picked, recipe_version: recipeVersion, execution_status: EXECUTION_STATUS.FAILED, outcome: PROCESS_OUTCOME.PENDING,
        fail_reason_code: null, defect_catalog_version: null, ...timing(), consumed_lots: [], artifacts: [],
      }, { target_machine_id: printer }, null, recipeId));
      await this.state(MACHINE_STATE.EXECUTE, MACHINE_STATE.IDLE, GANTRY_FAIL.MOVE_FAILED);
      log(LOG_EVENTS.GANTRY_MOVE_FAILED, { action: move, printer, reason: GANTRY_ALARM_CODE });
      return;
    }
    if (action.fault === GANTRY_FAULT.EMPTY_BED) {
      await sleep(step);
      this.at = printer;
      await this.event(MESSAGE.PROCESS_END, {
        ...unit, carrier_id: null, recipe_version: recipeVersion, execution_status: EXECUTION_STATUS.FAILED, outcome: PROCESS_OUTCOME.FAIL,
        fail_reason_code: GANTRY_DEFECT.NO_PART_ON_BED, defect_catalog_version: GANTRY_DEFECT_CATALOG, ...timing(), consumed_lots: [], artifacts: [],
      }, { target_machine_id: printer }, null, recipeId);
      await this.state(MACHINE_STATE.EXECUTE, MACHINE_STATE.IDLE, GANTRY_FAIL.NO_PART_ON_BED);
      log(LOG_EVENTS.GANTRY_MOVE_FAILED, { action: move, printer, reason: GANTRY_FAIL.NO_PART_ON_BED });
      return;
    }

    // 2. The events, in order: picked, the blank seated, the printed plate on the outfeed
    const placed = places ? (this.settings.mintPlate ?? mintPlate)() : null;
    const events: Array<[string, string]> = [];
    if (picked) events.push([GANTRY_EVENT.TRAY_PICKED, picked]);
    if (placed) events.push([GANTRY_EVENT.EMPTY_TRAY_PLACED, placed]);
    if (picked) events.push([GANTRY_EVENT.TRAY_ON_OUTFEED, picked]);
    for (const [index, [code, plate]] of events.entries()) {
      await sleep(step);
      this.at = printer;
      await this.event(MESSAGE.PROCESSING_EVENT_OCCURRED, {
        event_sequence: index + 1, ...unit, carrier_id: plate, work_order_id: workOrderId, recipe_version: recipeVersion,
        event_code: code, event_catalog_version: GANTRY_EVENT_CATALOG, process_step: move,
      }, { target_machine_id: printer }, null, recipeId);
    }

    // 3. The end with the plate seated, then the printed plate's exit
    await this.event(MESSAGE.PROCESS_END, {
      ...unit, carrier_id: picked, recipe_version: recipeVersion, execution_status: EXECUTION_STATUS.COMPLETED, outcome: PROCESS_OUTCOME.PASS,
      fail_reason_code: GANTRY_DEFECT.NONE, defect_catalog_version: GANTRY_DEFECT_CATALOG, ...timing(), consumed_lots: [], artifacts: [],
    }, { target_machine_id: printer, placed_carrier_id: placed }, null, recipeId);
    if (picked) {
      await this.event(MESSAGE.PRODUCT_EXIT, { ...unit, carrier_id: picked, departure_reason: DEPARTURE.NORMAL_TRANSFER, destination_station_id: this.floor.firstStation() });
    }
    await this.state(MACHINE_STATE.EXECUTE, MACHINE_STATE.IDLE, move);
    log(LOG_EVENTS.GANTRY_MOVE_DONE, { action: move, printer, picked, placed });
    if (picked) this.floor.enter(picked);
  }

  /** One action is over; with none behind it the gantry is ready for work. */
  private async release(): Promise<void> {
    this.busy -= 1;
    if (this.busy === 0) await this.ready();
  }
}
