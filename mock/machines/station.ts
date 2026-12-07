import { randomUUID } from 'node:crypto';

import { Machines, type FleetDef, type MachineDef, type MachineLink } from '@hotmeshio/long-tail';

import { log } from '../../src/lib/logger';
import { ALARM_LEVEL, DEPARTURE_REASON, LOG_EVENTS, STATION_MESSAGE, STATION_STATUS } from '../../src/modules/constants';
import type { Floor } from '../floor';
import { MockMachine, sleep, type MachineSettings, type Reply } from './machine';

const { LEVEL, REPLY_STATUS } = Machines;

/** The protocol level each station alarm goes out at. */
export const WIRE_LEVEL = { [ALARM_LEVEL.PAUSED]: LEVEL.WARNING, [ALARM_LEVEL.FATAL]: LEVEL.CRITICAL } as const;
export const STATION_ALARM = { PAUSED: 'station-paused', FAULT: 'station-fault' } as const;

export interface StationSettings extends MachineSettings {
  /** Orders the station pauses on once, then finishes. */
  pauseOrders?: string[];
  /** Orders the station faults on once, mid-job. */
  faultOrders?: string[];
  /** Plates the station works at once; one when unset. */
  capacity?: number;
}

interface Visit { ref: string; carrierId: string }

/**
 * A conveyor station that asks before it works. It scans each plate that
 * arrives and reports the scan; the answer to that report names the job. An
 * accepted plate is processed and passed on; a rejected one is taken off the
 * conveyor. A plate whose job failed or faulted stays, and is scanned again.
 * A plate the site calls for is set down at the station's entry. The station
 * works up to `capacity` plates at once, each under its own scan.
 */
export class MockStation extends MockMachine {
  private readonly visits = new Map<string, Visit>();
  private readonly seen = new Set<string>();
  private readonly places: Promise<void>[];
  private readonly load: number[];

  constructor(def: MachineDef, fleet: FleetDef, link: MachineLink, protected readonly settings: StationSettings, private readonly floor: Floor) {
    super(def, fleet, link, settings, {
      online: LOG_EVENTS.STATION_ONLINE,
      queued: LOG_EVENTS.STATION_JOB_QUEUED,
      done: LOG_EVENTS.STATION_JOB_DONE,
      failed: LOG_EVENTS.STATION_JOB_FAILED,
    });
    const capacity = Math.max(1, settings.capacity ?? 1);
    this.places = Array.from({ length: capacity }, () => Promise.resolve());
    this.load = Array.from({ length: capacity }, () => 0);
    floor.join(def.process, (carrierId) => this.queue(() => this.scan(carrierId)));
  }

  override async idle(): Promise<void> {
    await super.idle();
    await Promise.all(this.places);
  }

  protected async dispatch(): Promise<Reply> {
    return { status: REPLY_STATUS.REFUSED, reason: `the station asks for its jobs; answer its ${STATION_MESSAGE.ENTRY_SCAN}` };
  }

  protected command(op: string, args: Record<string, any>, _cmdId: string, respondingTo?: string): Promise<Reply> | null {
    if (op === STATION_MESSAGE.ENTRY_CALL) return Promise.resolve(this.call(args));
    if (op !== STATION_MESSAGE.JOB_CREATE) return null;
    const visit = this.visits.get(respondingTo ?? '') ?? [...this.visits.values()].find((each) => each.carrierId === args.carrier_id);
    if (!visit) return Promise.resolve({ status: REPLY_STATUS.REFUSED, reason: 'no plate waits for that answer', silent: true });
    this.visits.delete(visit.ref);
    const after = async () => this.occupy(() => this.run(visit, args));
    return Promise.resolve({ status: REPLY_STATUS.ACCEPTED, reason: `job for ${visit.carrierId}`, silent: true, after });
  }

  /** Take a named plate at the entry; it is scanned like any plate that arrives. */
  private call(args: Record<string, any>): Reply {
    const carrierId = typeof args.carrier_id === 'string' ? args.carrier_id : '';
    if (!carrierId) return { status: REPLY_STATUS.REFUSED, reason: 'the call names no plate' };
    const after = async () => this.floor.place(carrierId, this.def.process);
    return { status: REPLY_STATUS.ACCEPTED, reason: `plate ${carrierId} called`, after };
  }

  private queue(step: () => Promise<void>): void {
    this.work = this.work.then(step).catch((err) => {
      log(LOG_EVENTS.STATION_JOB_FAILED, { machineId: this.machineId, reason: err instanceof Error ? err.message : String(err) });
    });
  }

  /** Work a job in the least busy of the station's places. */
  private occupy(step: () => Promise<void>): void {
    const at = this.load.indexOf(Math.min(...this.load));
    this.load[at] += 1;
    this.places[at] = this.places[at].then(step).catch((err) => {
      log(LOG_EVENTS.STATION_JOB_FAILED, { machineId: this.machineId, reason: err instanceof Error ? err.message : String(err) });
    }).finally(() => { this.load[at] -= 1; });
  }

  private async scan(carrierId: string): Promise<void> {
    const visit: Visit = { ref: randomUUID(), carrierId };
    this.visits.set(visit.ref, visit);
    await this.publishReport(STATION_MESSAGE.ENTRY_SCAN, { ref: visit.ref, carrier_id: carrierId, scan_status: STATION_STATUS.READ });
  }

  private async run(visit: Visit, args: Record<string, any>): Promise<void> {
    // 1. Acknowledge the answer; a rejected plate leaves the conveyor
    const tag = { ref: visit.ref, carrier_id: visit.carrierId };
    const orderId: string = args.orderId ?? args.orderRef ?? args.units?.[0]?.unitId ?? visit.carrierId;
    const job = { ...tag, process_job_id: args.process_job_id ?? `${orderId}-${this.def.process}` };
    if (args.status === STATION_STATUS.REJECTED) {
      await this.publishReport(STATION_MESSAGE.JOB_CREATE_ACK, { ...job, result: STATION_STATUS.REJECTED, reason_code: args.reason ?? null });
      await this.publishReport(STATION_MESSAGE.PRODUCT_EXIT, { ...job, departure_reason: DEPARTURE_REASON.MANUAL_REMOVAL });
      return;
    }
    await this.publishReport(STATION_MESSAGE.JOB_CREATE_ACK, { ...job, result: STATION_STATUS.ACCEPTED, reason_code: null });

    // 2. Work the job, pausing or faulting where told to
    log(LOG_EVENTS.STATION_JOB_QUEUED, { machineId: this.machineId, orderId, carrierId: visit.carrierId });
    await this.publishReport(STATION_MESSAGE.PROCESS_START, { ...job, order_id: orderId });
    if (this.once(STATION_ALARM.PAUSED, this.settings.pauseOrders, orderId)) await this.alarm(STATION_ALARM.PAUSED, ALARM_LEVEL.PAUSED, orderId);
    await sleep(this.settings.cycleMs);
    if (this.once(STATION_ALARM.FAULT, this.settings.faultOrders, orderId)) {
      log(LOG_EVENTS.STATION_JOB_FAILED, { machineId: this.machineId, orderId, reason: STATION_ALARM.FAULT });
      await this.alarm(STATION_ALARM.FAULT, ALARM_LEVEL.FATAL, orderId);
      return this.scan(visit.carrierId);
    }

    // 3. Report the outcome; a passed plate moves on, a failed one is scanned again
    const failed = this.once(STATION_STATUS.FAIL, this.settings.failOrders, orderId);
    this.cycles += 1;
    await this.publishReport(STATION_MESSAGE.PROCESS_END, {
      ...job, order_id: orderId,
      execution_status: STATION_STATUS.COMPLETED,
      outcome: failed ? STATION_STATUS.FAIL : STATION_STATUS.PASS,
      fail_reason_code: failed ? this.def.rejectReason : null,
    });
    await this.publishSnapshot();
    if (failed) {
      log(LOG_EVENTS.STATION_JOB_FAILED, { machineId: this.machineId, orderId, reason: this.def.rejectReason });
      await sleep(this.settings.cycleMs);
      return this.scan(visit.carrierId);
    }
    await this.publishReport(STATION_MESSAGE.PRODUCT_EXIT, { ...job, order_id: orderId, departure_reason: DEPARTURE_REASON.NORMAL_TRANSFER });
    log(LOG_EVENTS.STATION_JOB_DONE, { machineId: this.machineId, orderId });
    this.floor.pass(visit.carrierId, this.def.process);
  }

  /** Raise an alarm, hold for a cycle, and clear it. */
  private async alarm(alarmId: string, level: keyof typeof WIRE_LEVEL, orderId: string): Promise<void> {
    await this.raiseAlarm(alarmId, alarmId, WIRE_LEVEL[level], `${level} on ${orderId}`);
    await sleep(this.settings.cycleMs);
    await this.clearAlarm(alarmId);
  }

  /** Whether an order is listed and this is the first time it is asked about. */
  private once(trouble: string, orders: string[] | undefined, orderId: string): boolean {
    const key = `${trouble}:${orderId}`;
    if (!orders?.includes(orderId) || this.seen.has(key)) return false;
    this.seen.add(key);
    return true;
  }
}
