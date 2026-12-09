import { randomBytes, randomUUID } from 'node:crypto';

import { Machines, type FleetDef, type MachineDef, type MachineLink } from '@hotmeshio/long-tail';

import {
  ACK_RESULT, COMMUNICATION, DEPARTURE, EXECUTION_STATUS, HEARTBEAT_SECONDS, MACHINE_STATE, MESSAGE, PLC_CONNECTION, PROCESS_OUTCOME,
  PRODUCT_STATE, REASON_CODE, SPEC_CHANNEL, STATUS_REASON, specTopic, stationMessage, type StationScope,
} from '../../src/fleets/spec';
import { log } from '../../src/lib/logger';
import { GANTRY_EVENT, GANTRY_FAIL, GANTRY_MOVE, LOG_EVENTS } from '../../src/modules/constants';
import type { Floor } from '../floor';
import { sleep } from './machine';

const { QOS } = Machines;
const PLATE_PREFIX = 'PL-';

export interface GantrySettings {
  topicRoot: string;
  timezone: string;
  /** How long one action takes. */
  cycleMs: number;
  /** connection_status and ready_for_work on a timer; tests turn it off. */
  heartbeats: boolean;
  /** How many actions it rejects before it takes one. */
  refuses?: number;
  /** How many pickups find no plate on the bed before one finds a plate. */
  emptyBeds?: number;
  /** How many pickups read a different plate than the site expected. */
  wrongTrays?: number;
  /** The serial of the next blank plate. */
  mintPlate?: () => string;
}

/** One action as the site sent it in `process_job_create`. */
interface Action {
  messageId: string;
  commandId: string;
  jobId: string;
  action: string;
  printer: string;
  productId: string | null;
  expected: string | null;
  expiresAt: string | null;
}

const mintPlate = () => `${PLATE_PREFIX}${randomBytes(3).toString('hex').toUpperCase()}`;

/**
 * The gantry over the printer row, speaking the line spec one action at a
 * time. It says `ready_for_work` when it is free, takes one
 * `process_job_create`, acknowledges it, and reports the plate it read at
 * pick, each event (the blank plate is seated before the printed one goes to
 * the outfeed), the end with the plate it seated, and the printed plate's exit.
 * A repeated job gets its stored acknowledgement again and nothing moves twice.
 */
export class MockGantry {
  private readonly scope: StationScope;
  private readonly acks = new Map<string, Record<string, unknown>>();
  private connectionId = randomUUID();
  private work: Promise<void> = Promise.resolve();
  private busy = 0;
  private refused = 0;
  private emptied = 0;
  private misread = 0;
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

  /** Publish one event; resolves with its message id. */
  private async event(name: string, fields: Record<string, unknown>, payload: Record<string, unknown> = {}, respondingTo: string | null = null): Promise<string> {
    const messageId = randomUUID();
    const message = stationMessage(name, this.scope, { messageId, at: new Date(), respondingTo }, fields, payload);
    if (this.link.connected) await this.link.publish(this.topic(SPEC_CHANNEL.EVENTS), JSON.stringify(message), { qos: QOS.RELIABLE, retain: false });
    return messageId;
  }

  private ready(): Promise<string> {
    return this.event(MESSAGE.READY_FOR_WORK, { position: this.at });
  }

  private state(from: string, to: string): Promise<string> {
    return this.event(MESSAGE.MACHINE_STATE_CHANGE, { previous_state: from, current_state: to });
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
    const action: Action = {
      messageId: String(msg.message_id), commandId: String(msg.command_id ?? ''), jobId: String(msg.process_job_id ?? ''),
      action: String(msg.action ?? ''), printer: String(msg.target_machine_id ?? ''), productId: msg.product_id ?? null,
      expected: msg.expected_carrier_id ?? null, expiresAt: msg.expires_at ?? null,
    };
    const reason = this.refusal(action);
    const ack = { command_id: action.commandId, process_job_id: action.jobId, result: reason ? ACK_RESULT.REJECTED : ACK_RESULT.ACCEPTED, reason_code: reason };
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

  /** Why an action is turned down; null when it is taken. */
  private refusal(action: Action): string | null {
    const picks = action.action !== GANTRY_MOVE.LOAD;
    if (!Object.values(GANTRY_MOVE).includes(action.action as never) || !action.printer || !action.jobId || (picks && !action.expected)) return REASON_CODE.INVALID_PAYLOAD;
    if (action.expiresAt && Date.parse(action.expiresAt) < Date.now()) return REASON_CODE.COMMAND_EXPIRED;
    if (this.refused < (this.settings.refuses ?? 0)) {
      this.refused += 1;
      return REASON_CODE.INVALID_PAYLOAD;
    }
    return null;
  }

  /** The plate read at pick: the one expected, unless this pickup is set to misread. */
  private read(expected: string): string {
    if (this.misread >= (this.settings.wrongTrays ?? 0)) return expected;
    this.misread += 1;
    return (this.settings.mintPlate ?? mintPlate)();
  }

  private async run(action: Action): Promise<void> {
    const { action: move, printer, jobId, productId } = action;
    const picks = move !== GANTRY_MOVE.LOAD;
    const places = move !== GANTRY_MOVE.UNLOAD;
    const unit = { process_job_id: jobId, product_id: productId };
    const steps = (picks ? 2 : 0) + (places ? 1 : 0);
    const step = this.settings.cycleMs / Math.max(1, steps);
    log(LOG_EVENTS.GANTRY_MOVE_STARTED, { action: move, printer });

    // 1. Out to the printer; the plate is identified at pick
    const picked = picks ? this.read(action.expected!) : null;
    await this.state(MACHINE_STATE.IDLE, MACHINE_STATE.EXECUTE);
    await this.event(MESSAGE.PROCESS_START, { ...unit, carrier_id: picked });
    if (picks && this.emptied < (this.settings.emptyBeds ?? 0)) {
      this.emptied += 1;
      await sleep(step);
      this.at = printer;
      await this.event(MESSAGE.PROCESS_END, {
        ...unit, carrier_id: null, execution_status: EXECUTION_STATUS.FAILED, outcome: PROCESS_OUTCOME.FAIL, product_state: PRODUCT_STATE.HOLD,
        fail_reason_code: GANTRY_FAIL.NO_PART_ON_BED,
      });
      await this.state(MACHINE_STATE.EXECUTE, MACHINE_STATE.IDLE);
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
      await this.event(MESSAGE.PROCESSING_EVENT_OCCURRED, { ...unit, event_code: code, event_sequence: index + 1, carrier_id: plate, target_machine_id: printer });
    }

    // 3. The end with the plate seated, then the printed plate's exit
    await this.event(MESSAGE.PROCESS_END, {
      ...unit, carrier_id: picked, execution_status: EXECUTION_STATUS.COMPLETED, outcome: PROCESS_OUTCOME.PASS, product_state: PRODUCT_STATE.COMPLETE,
    }, { placed_carrier_id: placed });
    if (picked) await this.event(MESSAGE.PRODUCT_EXIT, { ...unit, carrier_id: picked, departure_reason: DEPARTURE.NORMAL_TRANSFER });
    await this.state(MACHINE_STATE.EXECUTE, MACHINE_STATE.IDLE);
    log(LOG_EVENTS.GANTRY_MOVE_DONE, { action: move, printer, picked, placed });
    if (picked) this.floor.enter(picked);
  }

  /** One action is over; with none behind it the gantry is ready for work. */
  private async release(): Promise<void> {
    this.busy -= 1;
    if (this.busy === 0) await this.ready();
  }
}
