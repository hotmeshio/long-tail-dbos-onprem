import { randomBytes, randomUUID } from 'node:crypto';

import { Machines, type FleetDef, type MachineDef, type MachineLink } from '@hotmeshio/long-tail';

import {
  ACK_RESULT, COMMUNICATION, GANTRY_MODE, HEARTBEAT_SECONDS, MESSAGE, PLC_CONNECTION, REASON_CODE, SPEC_CHANNEL, STATUS_REASON,
  specTopic, stationMessage, type StationScope,
} from '../../src/fleets/spec';
import { ACTION_TYPE, nestPlates } from '../../src/fleets/gantry/encode';
import { jobOf } from '../../src/fleets/printer/bambu/protocol';
import { log } from '../../src/lib/logger';
import { LINE_DEFAULT, LOG_EVENTS } from '../../src/modules/constants';
import { AREA, GANTRY_FAULT } from '../../src/trials';
import type { Floor } from '../floor';
import type { Programs } from '../program';
import { GantryWork, type GantryAction, type WorkClock } from './gantry-work';
import { NEST_DEFAULTS, Nest, type NestSettings } from './gantry-nest';
import { GantryQueue } from './gantry-queue';

const { QOS } = Machines;
const PLATE_PREFIX = 'PL-';

export interface GantrySettings extends Partial<NestSettings> {
  topicRoot: string;
  timezone: string;
  /** How long one action takes. */
  cycleMs: number;
  /** How long a part-full nest waits, with nothing queued, before the gantry releases it. */
  releaseIdleMs?: number;
  /** A restart forgets which plates are in the nest, as a controller without saved state would. */
  forgetOnRestart?: boolean;
  /** connection_status on a timer; tests turn it off. */
  heartbeats: boolean;
  /** The trials on the floor: a move for a trial's unit may go wrong as the trial says, at the trial's pace. */
  programs?: Programs;
  /** The serial of the next blank plate. */
  mintPlate?: () => string;
}

/** How long a part-full nest waits for more work by default. */
export const RELEASE_IDLE_MS = 30_000;
/** How long a restart keeps the gantry off the network. */
const RESTART_MS = 500;

const mintPlate = () => `${PLATE_PREFIX}${randomBytes(3).toString('hex').toUpperCase()}`;

/**
 * The plate gantry over the printer row (the print orchestrator), speaking
 * Message Definitions v0.3.0. It takes every `schedule_gantry` at once,
 * acknowledges it, and works its queue one action at a time (gantry-work.ts).
 * Printed plates wait in its nest until it is full or the gantry has been idle
 * a while; then it sets them on the outfeed (`product_exit` each) and refills
 * its blanks. It answers `request_gantry_state` with what it holds, says so
 * unasked after every BIRTH, and takes the nest's plates back from the site
 * after a restart that forgot them. A repeated request gets its stored
 * acknowledgement again, and nothing moves twice.
 */
export class MockGantry {
  private readonly scope: StationScope;
  private readonly acks = new Map<string, Record<string, unknown>>();
  private readonly nest: Nest;
  private readonly queue: GantryQueue;
  private readonly work: GantryWork;
  private connectionId = randomUUID();
  private beat?: NodeJS.Timeout;
  private idleTimer?: NodeJS.Timeout;

  constructor(private readonly def: MachineDef, fleet: FleetDef, private readonly link: MachineLink, private readonly settings: GantrySettings, floor: Floor) {
    this.scope = { siteId: fleet.siteId, lineId: def.line ?? LINE_DEFAULT, machineId: def.address ?? def.machineId, timezone: settings.timezone, stationId: def.machineId, recipeId: null };
    this.nest = new Nest({ ...NEST_DEFAULTS, ...definedNest(settings) }, settings.mintPlate ?? mintPlate);
    this.queue = new GantryQueue(() => this.armIdleRelease(), (err) => log(LOG_EVENTS.GANTRY_MOVE_FAILED, { reason: err instanceof Error ? err.message : String(err) }));
    const clock: WorkClock = { stepMs: (unitId) => this.stepMs(unitId) };
    this.work = new GantryWork(this.nest, floor, clock, (name, fields) => this.event(name, fields), () => this.restart(true));
  }

  get machineId(): string {
    return this.def.machineId;
  }

  /** The printer it last stopped over. */
  get position(): string | null {
    return this.work.at;
  }

  async start(): Promise<void> {
    // 1. Connect with a Last Will, so a lost link reads as offline
    this.connectionId = randomUUID();
    const will = { topic: this.topic(SPEC_CHANNEL.TELEMETRY), payload: JSON.stringify(this.connection(STATUS_REASON.LWT)), retain: true };
    const clientId = `${this.scope.siteId}-${this.scope.lineId}-${this.scope.machineId}`;
    await this.link.connect({ clientId, will, onRestored: () => void this.birth() });

    // 2. Take the site's commands, say it is here, and say what it holds
    await this.link.subscribe(this.topic(SPEC_CHANNEL.COMMANDS), (msg) => this.command(msg.payload));
    await this.birth();
    if (this.settings.heartbeats) this.beat = setInterval(() => void this.heartbeat(), HEARTBEAT_SECONDS * 1000);
    log(LOG_EVENTS.GANTRY_ONLINE, { machineId: this.def.machineId, address: this.scope.machineId });
  }

  async stop(): Promise<void> {
    clearInterval(this.beat);
    clearTimeout(this.idleTimer);
    if (!this.link.connected) return;
    await this.status(STATUS_REASON.GRACEFUL_SHUTDOWN);
    await this.link.disconnect(true);
    if (this.settings.forgetOnRestart) this.work.forget();
  }

  /** Resolves when every action taken so far is done. */
  async idle(): Promise<void> {
    await this.queue.idle();
  }

  /** The power cut out and came back: a Last Will, then BIRTH, with the nest forgotten. */
  async restart(forget: boolean): Promise<void> {
    clearInterval(this.beat);
    log(LOG_EVENTS.GANTRY_RESTARTED, { machineId: this.def.machineId, forget });
    if (this.link.connected) await this.link.disconnect(false);
    if (forget) this.work.forget();
    await new Promise<void>((done) => setTimeout(done, Math.min(RESTART_MS, this.settings.cycleMs * 10)));
    await this.start();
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

  /** After every connect: BIRTH, then what it holds, unasked. */
  private async birth(): Promise<void> {
    await this.status(STATUS_REASON.BIRTH);
    await this.state(null);
  }

  private async heartbeat(): Promise<void> {
    await this.status(STATUS_REASON.HEARTBEAT);
  }

  /** Publish one event; every event carries `carrier_id`, null when it concerns no plate. Resolves with its message id. */
  private async event(name: string, fields: Record<string, unknown>, respondingTo: string | null = null): Promise<string> {
    const messageId = randomUUID();
    const message = stationMessage(name, this.scope, { messageId, at: new Date(), respondingTo }, { carrier_id: null, ...fields });
    if (this.link.connected) await this.link.publish(this.topic(SPEC_CHANNEL.EVENTS), JSON.stringify(message), { qos: QOS.RELIABLE, retain: false });
    return messageId;
  }

  /** `gantry_state`: the nest slot by slot, the gripper, the action under way and those queued behind it. */
  private state(respondingTo: string | null): Promise<string> {
    const mode = this.work.mode !== GANTRY_MODE.IDLE ? this.work.mode : this.queue.busy ? GANTRY_MODE.WORKING : GANTRY_MODE.IDLE;
    return this.event(MESSAGE.GANTRY_STATE, {
      state_known: this.nest.known,
      mode,
      current_action: this.work.current,
      queued_actions: this.queue.queued(),
      gripper_carrier_id: this.work.gripper,
      nest_capacity: this.nest.capacity,
      nest: this.nest.summary(),
      magazine_blanks: Number.isFinite(this.nest.magazine) ? this.nest.magazine : null,
    }, respondingTo);
  }

  private command(payload: string): void {
    let msg: Record<string, any>;
    try {
      msg = JSON.parse(payload);
    } catch {
      return;
    }
    const respondingTo = String(msg?.message_id ?? '');
    switch (msg?.message_name) {
      case MESSAGE.SCHEDULE_GANTRY:
        return this.schedule(msg);
      case MESSAGE.REQUEST_GANTRY_STATE:
        void this.state(respondingTo);
        return;
      case MESSAGE.RESTORE_GANTRY_STATE:
        this.work.restore(nestPlates(msg.nest).map((plate) => ({
          carrierId: plate.carrier_id, actionId: plate.action_id, processJobId: plate.process_job_id, productId: plate.product_id,
        })));
        void this.state(respondingTo);
        this.armIdleRelease();
        return;
      default:
    }
  }

  /** An action: acknowledged at once and queued behind the work already taken. */
  private schedule(msg: Record<string, any>): void {
    const stored = this.acks.get(String(msg.message_id));
    if (stored) {
      void this.event(MESSAGE.SCHEDULE_GANTRY_ACK, stored, String(msg.message_id));
      return;
    }
    const jobId = String(msg.process_job_id ?? '');
    const unitId = jobOf(jobId)?.unitId ?? null;
    const action: GantryAction = {
      messageId: String(msg.message_id), actionId: String(msg.action_id ?? ''), type: String(msg.action_type ?? ''),
      printerId: String(msg.printer_id ?? ''), location: String(msg.printer_location ?? ''), cubby: cubbyIn(msg),
      jobId, unitId, expected: msg.carrier_id ?? null, allowSwap: msg.allow_swap !== false,
      fault: this.programmed(String(msg.action_type ?? ''), unitId),
    };
    const reason = refusal(action);
    const ack = {
      action_id: action.actionId, printer_id: action.printerId, printer_location: action.location,
      carrier_id: reason ? null : action.expected,
      result: reason ? ACK_RESULT.REJECTED : ACK_RESULT.ACCEPTED, reason_code: reason,
      detail: reason ? `${action.type || 'the action'} at ${action.location || 'no location'} turned down` : `${action.type} at ${action.location} accepted`,
    };
    this.acks.set(action.messageId, ack);
    void this.event(MESSAGE.SCHEDULE_GANTRY_ACK, ack, action.messageId);
    if (reason) {
      log(LOG_EVENTS.GANTRY_MOVE_FAILED, { action: action.type, printer: action.location, reason });
      return;
    }
    clearTimeout(this.idleTimer);
    this.queue.push({ actionId: action.actionId, run: () => this.work.run(action) });
  }

  /** The fault a trial programs for an unload of its unit; a load picks nothing up and runs clean. */
  private programmed(type: string, unitId: string | null): string | null {
    const { programs } = this.settings;
    if (!programs || type !== ACTION_TYPE.UNLOAD || !unitId || !programs.of(unitId)) return null;
    return programs.strike(AREA.GANTRY, { unitId, attempt: programs.next(AREA.GANTRY, unitId) });
  }

  /** Half an action, at the unit's trial pace or the floor's. */
  private stepMs(unitId: string | null): number {
    const pace = unitId ? this.settings.programs?.pace(unitId) : undefined;
    return (pace ? pace.gantrySeconds * 1000 : this.settings.cycleMs) / 2;
  }

  /** With nothing queued and printed plates aboard, the gantry releases its nest after a while, at the newest plate's trial pace. */
  private armIdleRelease(): void {
    clearTimeout(this.idleTimer);
    const newest = this.nest.printed().at(-1);
    if (!newest) return;
    const pace = this.settings.programs?.pace(newest.productId);
    const waitMs = pace?.nestIdleSeconds !== undefined ? pace.nestIdleSeconds * 1000 : this.settings.releaseIdleMs ?? RELEASE_IDLE_MS;
    this.idleTimer = setTimeout(() => {
      if (this.queue.busy || !this.nest.printed().length || !this.nest.known) return;
      this.queue.push({ actionId: null, run: () => this.work.releaseNest('idle') });
    }, waitMs);
    this.idleTimer.unref?.();
  }
}

/** The nest settings the caller gave. */
function definedNest(settings: Partial<NestSettings>): Partial<NestSettings> {
  const { slots, blanksAfterRefill, magazine } = settings;
  return { ...(slots ? { slots } : {}), ...(blanksAfterRefill !== undefined ? { blanksAfterRefill } : {}), ...(magazine !== undefined ? { magazine } : {}) };
}

/** The rack place a `schedule_gantry` names; null when any of the three is missing. */
function cubbyIn(msg: Record<string, unknown>): GantryAction['cubby'] {
  const [row, column, side] = [msg.printer_row, msg.printer_column, msg.printer_side];
  return [row, column, side].every((n) => Number.isInteger(n)) ? { row: row as number, column: column as number, side: side as number } : null;
}

/** Why an action is turned down; null when it is taken. */
function refusal(action: GantryAction): string | null {
  const known = action.type === ACTION_TYPE.LOAD || action.type === ACTION_TYPE.UNLOAD;
  if (!known || !action.actionId || !action.location || !action.printerId || !action.cubby || (action.type === ACTION_TYPE.UNLOAD && !action.expected)) return REASON_CODE.INVALID_PAYLOAD;
  return action.fault === GANTRY_FAULT.REFUSED ? REASON_CODE.INVALID_PAYLOAD : null;
}
