import { randomBytes, randomUUID } from 'node:crypto';

import { Machines, type FleetDef, type MachineDef, type MachineLink } from '@hotmeshio/long-tail';

import {
  ACK_RESULT, COMMUNICATION, DEPARTURE, HEARTBEAT_SECONDS, MESSAGE, PLC_CONNECTION, REASON_CODE, SCAN_STATUS, SEVERITY, SPEC_CHANNEL,
  STATUS_REASON, specTopic, stationMessage, type StationScope,
} from '../../src/fleets/spec';
import { ACTION_TYPE } from '../../src/fleets/gantry/encode';
import { jobOf } from '../../src/fleets/printer/bambu/protocol';
import { log } from '../../src/lib/logger';
import { GANTRY_ALARM, LOG_EVENTS } from '../../src/modules/constants';
import { AREA, GANTRY_FAULT } from '../../src/trials';
import type { Floor } from '../floor';
import type { Programs } from '../program';
import { sleep } from './machine';

const ALARM_CATALOG_VERSION = '1';

const { QOS } = Machines;
const PLATE_PREFIX = 'PL-';

export interface GantrySettings {
  topicRoot: string;
  timezone: string;
  /** How long one action takes. */
  cycleMs: number;
  /** connection_status on a timer; tests turn it off. */
  heartbeats: boolean;
  /** The trials on the floor: a move for a trial's unit may go wrong as the trial says, at the trial's pace. */
  programs?: Programs;
  /** The serial of the next blank plate. */
  mintPlate?: () => string;
}

/** One action as the site sent it in `schedule_gantry`. */
interface Action {
  messageId: string;
  actionId: string;
  type: string;
  printerId: string;
  location: string;
  /** The finished print an unload clears, which names its unit. */
  jobId: string;
  unitId: string | null;
  expected: string | null;
  /** The fault the trial programs for this move, if any. */
  fault: string | null;
}

const mintPlate = () => `${PLATE_PREFIX}${randomBytes(3).toString('hex').toUpperCase()}`;

/**
 * The plate gantry over the printer row (the print orchestrator), speaking
 * Message Definitions v0.3.0 one action at a time. It takes `schedule_gantry`
 * and acknowledges it. An unload lifts the printed plate, seats a blank one in
 * the same visit and reports both in `product_unload`, then scans the blank
 * (`product_entry_scan`) and sets the printed plate on the outfeed
 * (`product_exit`). A load seats a blank and scans it. A repeated request gets
 * its stored acknowledgement again and nothing moves twice. A move for a
 * trial's unit goes wrong as the trial says, raising an alarm that names the
 * action.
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

  /** After every connect: BIRTH. */
  private async birth(): Promise<void> {
    await this.status(STATUS_REASON.BIRTH);
  }

  private async heartbeat(): Promise<void> {
    await this.status(STATUS_REASON.HEARTBEAT);
  }

  /** Publish one event; every event carries `carrier_id`, null when it concerns no plate. Resolves with its message id. */
  private async event(name: string, fields: Record<string, unknown>, payload: Record<string, unknown> = {}, respondingTo: string | null = null, recipeId: string | null = null): Promise<string> {
    const messageId = randomUUID();
    const message = stationMessage(name, { ...this.scope, recipeId }, { messageId, at: new Date(), respondingTo }, { carrier_id: null, ...fields }, payload);
    if (this.link.connected) await this.link.publish(this.topic(SPEC_CHANNEL.EVENTS), JSON.stringify(message), { qos: QOS.RELIABLE, retain: false });
    return messageId;
  }

  private command(payload: string): void {
    let msg: Record<string, any>;
    try {
      msg = JSON.parse(payload);
    } catch {
      return;
    }
    if (msg?.message_name !== MESSAGE.SCHEDULE_GANTRY) return;
    const stored = this.acks.get(String(msg.message_id));
    if (stored) {
      void this.event(MESSAGE.SCHEDULE_GANTRY_ACK, stored, {}, String(msg.message_id));
      return;
    }
    const jobId = String(msg.process_job_id ?? '');
    const unitId = jobOf(jobId)?.unitId ?? null;
    const action: Action = {
      messageId: String(msg.message_id), actionId: String(msg.action_id ?? ''), type: String(msg.action_type ?? ''),
      printerId: String(msg.printer_id ?? ''), location: String(msg.printer_location ?? ''),
      jobId, unitId, expected: msg.carrier_id ?? null,
      fault: this.programmed(String(msg.action_type ?? ''), unitId),
    };
    const reason = this.refusal(action);
    const ack = {
      action_id: action.actionId, printer_id: action.printerId, printer_location: action.location,
      carrier_id: reason ? null : action.expected,
      result: reason ? ACK_RESULT.REJECTED : ACK_RESULT.ACCEPTED, reason_code: reason,
      detail: reason ? `${action.type || 'the action'} at ${action.location || 'no location'} turned down` : `${action.type} at ${action.location} accepted`,
    };
    this.acks.set(action.messageId, ack);
    void this.event(MESSAGE.SCHEDULE_GANTRY_ACK, ack, {}, action.messageId);
    if (reason) {
      log(LOG_EVENTS.GANTRY_MOVE_FAILED, { action: action.type, printer: action.location, reason });
      return;
    }
    this.busy += 1;
    this.work = this.work.then(() => this.run(action)).catch((err) => {
      log(LOG_EVENTS.GANTRY_MOVE_FAILED, { action: action.type, printer: action.location, reason: err instanceof Error ? err.message : String(err) });
    }).finally(() => { this.busy -= 1; });
  }

  /** The fault a trial programs for an unload of its unit; a load picks nothing up and runs clean. */
  private programmed(type: string, unitId: string | null): string | null {
    const { programs } = this.settings;
    if (!programs || type !== ACTION_TYPE.UNLOAD || !unitId || !programs.of(unitId)) return null;
    return programs.strike(AREA.GANTRY, { unitId, attempt: programs.next(AREA.GANTRY, unitId) });
  }

  /** Why an action is turned down; null when it is taken. */
  private refusal(action: Action): string | null {
    const known = action.type === ACTION_TYPE.LOAD || action.type === ACTION_TYPE.UNLOAD;
    if (!known || !action.actionId || !action.location || !action.printerId || (action.type === ACTION_TYPE.UNLOAD && !action.expected)) return REASON_CODE.INVALID_PAYLOAD;
    return action.fault === GANTRY_FAULT.REFUSED ? REASON_CODE.INVALID_PAYLOAD : null;
  }

  /** The plate read at pick: the one expected, unless the trial has this pickup misread. */
  private read(action: Action): string {
    return action.fault === GANTRY_FAULT.WRONG_TRAY ? (this.settings.mintPlate ?? mintPlate)() : action.expected!;
  }

  /** An alarm raised against the action and cleared once a person would have seen it; it names the plate held, if any. */
  private async alarm(action: Action, code: string, severity: string, text: string, carrierId: string | null): Promise<void> {
    const fields = {
      action_id: action.actionId, alarm_uuid: randomUUID(), alarm_code: code, alarm_catalog_version: ALARM_CATALOG_VERSION, severity,
      message: text, caused_stop: true, carrier_id: carrierId,
    };
    const raisedAt = new Date().toISOString();
    await this.event(MESSAGE.ALARM_OCCURRED, { ...fields, active: true });
    await this.event(MESSAGE.ALARM_CLEARED, { ...fields, active: false, cleared_ts: new Date().toISOString(), triggered_ts: raisedAt, ack_ts: null, downtime_event_id: null });
  }

  /** The blank plate seated, scanned, as the gantry reads it before the printer may print on it. */
  private placement(action: Action, placed: string): Promise<string> {
    return this.event(MESSAGE.PRODUCT_ENTRY_SCAN, {
      action_id: action.actionId, printer_id: action.printerId, printer_location: action.location,
      carrier_id: placed, scan_data: placed, scan_status: SCAN_STATUS.READ,
    });
  }

  private async run(action: Action): Promise<void> {
    const pace = action.unitId ? this.settings.programs?.pace(action.unitId) : undefined;
    const step = (pace ? pace.gantrySeconds * 1000 : this.settings.cycleMs) / 2;
    log(LOG_EVENTS.GANTRY_MOVE_STARTED, { action: action.type, printer: action.location });
    await sleep(step);
    this.at = action.location;

    // 1. A load seats a blank and scans it
    if (action.type === ACTION_TYPE.LOAD) {
      const placed = (this.settings.mintPlate ?? mintPlate)();
      await this.placement(action, placed);
      log(LOG_EVENTS.GANTRY_MOVE_DONE, { action: action.type, printer: action.location, picked: null, placed });
      return;
    }

    // 2. An unload checks the bed: no part there, nothing moves (CR-17)
    if (action.fault === GANTRY_FAULT.EMPTY_BED) {
      await this.alarm(action, GANTRY_ALARM.NO_PART, SEVERITY.WARNING, `No part on the plate at ${action.location}`, null);
      log(LOG_EVENTS.GANTRY_MOVE_FAILED, { action: action.type, printer: action.location, reason: GANTRY_ALARM.NO_PART });
      return;
    }
    const picked = this.read(action);
    if (action.fault === GANTRY_FAULT.ALARM) {
      await this.alarm(action, GANTRY_ALARM.JAM, SEVERITY.CRITICAL, `Gantry jammed at ${action.location}`, picked);
      log(LOG_EVENTS.GANTRY_MOVE_FAILED, { action: action.type, printer: action.location, reason: GANTRY_ALARM.JAM });
      return;
    }

    // 3. The swap: the printed plate off, a blank on, both reported; the blank scanned; the printed plate onto the outfeed
    await sleep(step);
    const placed = (this.settings.mintPlate ?? mintPlate)();
    await this.event(MESSAGE.PRODUCT_UNLOAD, {
      action_id: action.actionId, printer_id: action.printerId, printer_location: action.location, process_job_id: action.jobId,
      carrier_id: picked, action_type: ACTION_TYPE.SWAP, placed_carrier_id: placed,
    });
    await this.placement(action, placed);
    await this.event(MESSAGE.PRODUCT_EXIT, {
      process_job_id: action.jobId, product_id: action.unitId, carrier_id: picked,
      departure_reason: DEPARTURE.NORMAL_TRANSFER, destination_station_id: this.floor.firstStation(),
    });
    log(LOG_EVENTS.GANTRY_MOVE_DONE, { action: action.type, printer: action.location, picked, placed });
    this.floor.enter(picked);
  }
}
