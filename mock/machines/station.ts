import { createHash, randomUUID } from 'node:crypto';

import { Machines, type FleetDef, type MachineDef, type MachineLink } from '@hotmeshio/long-tail';

import {
  ACK_RESULT, COMMUNICATION, DEPARTURE, EXECUTION_STATUS, HEARTBEAT_SECONDS, MESSAGE, PLC_CONNECTION, PROCESSING_MODE,
  MATERIAL_REASON, PROCESS_OUTCOME, REASON_CODE, SCAN_STATUS, SPEC_CHANNEL, STATUS_REASON, specTopic, stationMessage,
  type StationScope,
} from '../../src/fleets/spec';
import { DEFECT_CATALOG_VERSION, SCAN_TRIES, glueLinerOf, profileOf, type StationAlarm, type StationProfile } from '../../src/fleets/station/catalog';
import type { JobBody } from '../../src/fleets/station/job';
import { conveyorTopic, type ConveyorArrival } from '../../src/floor/conveyor';
import { log } from '../../src/lib/logger';
import { LINE_DEFAULT, LOG_EVENTS } from '../../src/modules/constants';
import { AREA, STATION_FAULT } from '../../src/trials';
import type { Floor } from '../floor';
import { GlueBay } from './glue-bay';
import type { Programs } from '../program';
import { sleep } from './machine';
import type { ReadFile } from './share';

const { QOS } = Machines;

/** How long a passed carrier takes to leave the station after its end. */
const EXIT_MS = 1000;
/** How long a scanned carrier waits for its job before the station scans it again when it arrives. */
const RESCAN_MS = 60_000;

export interface StationSettings {
  topicRoot: string;
  timezone: string;
  cycleMs: number;
  /** connection_status on a timer; tests turn it off. */
  heartbeats: boolean;
  /** Reads a job's files from the site's share. */
  readFile: ReadFile;
  /** The trials on the floor: a visit by a trial's unit may go wrong as the trial says, at the trial's pace. */
  programs?: Programs;
  /** Carriers the station works at once; one when unset. */
  capacity?: number;
}

interface Job extends JobBody { message_id: string; action_id?: string }
/** A plate scanned at the entry and waiting for its job: when it was scanned, its unit, and the fault its trial programs for this visit. */
interface Visit { scannedAt: number; unitId: string | null; fault: string | null }
interface EventOptions { respondingTo?: string; recipeId?: string | null; payload?: Record<string, unknown> }
interface RaisedAlarm { fields: Record<string, unknown>; raisedAt: string }

const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex');

/** What the station measured on the carrier, as `process_end` reports it in `payload`. */
export function measured(process: string, failed: boolean): Record<string, unknown> {
  const m = profileOf(process).measure;
  const actual = Number((m.setpoint + (failed ? m.tolerance * 2 : m.drift)).toFixed(3));
  return {
    [m.name]: {
      value_type: 'number', actual, unit: m.unit, quality: 'GOOD', setpoint: m.setpoint,
      tolerance_min: m.setpoint - m.tolerance, tolerance_max: m.setpoint + m.tolerance, in_spec: !failed,
    },
  };
}

/**
 * A station on the conveyor that speaks the line spec. Its reader scans each
 * carrier the conveyor brings to its entry, and it waits for the job. It reads the job's files from the
 * site's share and checks each hash, acknowledges, works the carrier, and
 * reports its start, its end and its exit. A BYPASS job passes the carrier on
 * untouched. A carrier that failed or was refused is taken off the line for a
 * person; one lost to a fault leaves the line. A visit by a trial's unit goes
 * wrong as the trial says.
 */
export class MockStation {
  private readonly waiting = new Map<string, Visit>();
  private readonly working = new Set<string>();
  private readonly jobs = new Set<string>();
  private readonly places: Promise<void>[];
  private readonly load: number[];
  private readonly scope: StationScope;
  private readonly profile: StationProfile;
  private connectionId = randomUUID();
  private work: Promise<void> = Promise.resolve();
  private readonly glue: GlueBay | null;
  private beat?: NodeJS.Timeout;

  constructor(private readonly def: MachineDef, fleet: FleetDef, private readonly link: MachineLink, private readonly settings: StationSettings, private readonly floor: Floor) {
    const capacity = Math.max(1, settings.capacity ?? 1);
    this.places = Array.from({ length: capacity }, () => Promise.resolve());
    this.load = Array.from({ length: capacity }, () => 0);
    this.scope = {
      siteId: fleet.siteId, lineId: def.line ?? LINE_DEFAULT, machineId: def.address ?? def.machineId,
      timezone: settings.timezone, stationId: def.machineId, recipeId: null,
    };
    this.profile = profileOf(def.process);
    const { glue } = this.profile;
    this.glue = glue ? new GlueBay(glue.bay, glueLinerOf(def.machineId), (name, linerId, fields) => this.event(name, linerId, fields)) : null;
    floor.join(def.process, def.machineId, (carrierId) => this.arrive(JSON.stringify({ carrierId })));
  }

  get machineId(): string {
    return this.def.machineId;
  }

  async start(): Promise<void> {
    // 1. Connect with a Last Will, so a lost link reads as offline
    this.connectionId = randomUUID();
    const will = { topic: this.topic(SPEC_CHANNEL.TELEMETRY), payload: JSON.stringify(this.connection(STATUS_REASON.LWT)), retain: true };
    const clientId = `${this.scope.siteId}-${this.scope.lineId}-${this.scope.machineId}`;
    await this.link.connect({ clientId, will, onRestored: () => void this.status(STATUS_REASON.BIRTH) });

    // 2. Take the site's commands and the plates the conveyor brings, then say it is here
    await this.link.subscribe(this.topic(SPEC_CHANNEL.COMMANDS), (msg) => this.command(msg.payload));
    await this.link.subscribe(conveyorTopic(this.scope.siteId, this.def.process), (msg) => this.arrive(msg.payload));
    await this.status(STATUS_REASON.BIRTH);
    await this.glue?.load();
    if (this.settings.heartbeats) this.beat = setInterval(() => void this.status(STATUS_REASON.HEARTBEAT), HEARTBEAT_SECONDS * 1000);
    log(LOG_EVENTS.STATION_ONLINE, { machineId: this.def.machineId, address: this.scope.machineId });
  }

  async stop(): Promise<void> {
    clearInterval(this.beat);
    this.glue?.stop();
    if (!this.link.connected) return;
    await this.status(STATUS_REASON.GRACEFUL_SHUTDOWN);
    await this.link.disconnect(true);
  }

  /** Resolves when every carrier scanned so far has been worked. */
  async idle(): Promise<void> {
    await this.work;
    await Promise.all(this.places);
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

  /** Publish one event about a carrier; resolves with its message id. */
  private async event(name: string, carrierId: string, fields: Record<string, unknown>, options: EventOptions = {}): Promise<string> {
    const messageId = randomUUID();
    const scope = { ...this.scope, recipeId: options.recipeId ?? null };
    const stamp = { messageId, at: new Date(), respondingTo: options.respondingTo ?? null };
    const message = stationMessage(name, scope, stamp, { carrier_id: carrierId, ...fields }, options.payload ?? {});
    if (this.link.connected) await this.link.publish(this.topic(SPEC_CHANNEL.EVENTS), JSON.stringify(message), { qos: QOS.RELIABLE, retain: false });
    return messageId;
  }

  /** A command from the site: the answer to its glue load, or a job for a carrier waiting at the entry. A job sent again is taken once. */
  private command(payload: Buffer | string): void {
    let msg: Record<string, any>;
    try {
      msg = JSON.parse(payload.toString());
    } catch {
      return;
    }
    if (this.glue?.answer(msg)) return;
    if (msg?.message_name !== MESSAGE.PROCESS_JOB_CREATE || this.jobs.has(msg.message_id)) return;
    this.jobs.add(msg.message_id);
    const job = msg as Job;
    const carrierId = job.units?.[0]?.carrier_id ?? '';
    const visit = this.waiting.get(carrierId);
    if (!visit) return;
    this.waiting.delete(carrierId);
    this.working.add(carrierId);
    this.occupy(() => this.run(carrierId, job, visit).finally(() => this.working.delete(carrierId)));
  }

  /** A carrier at the entry: the reader scans it, unless it is already inside or scanned and waiting for its job. */
  private arrive(payload: Buffer | string): void {
    let arrival: Partial<ConveyorArrival>;
    try {
      arrival = JSON.parse(payload.toString());
    } catch {
      return;
    }
    const carrierId = typeof arrival?.carrierId === 'string' ? arrival.carrierId : '';
    if (!carrierId || this.working.has(carrierId)) return;
    const waiting = this.waiting.get(carrierId);
    if (waiting && Date.now() - waiting.scannedAt < RESCAN_MS) return;
    const unitId = typeof arrival.unitId === 'string' ? arrival.unitId : null;
    const visit: Visit = { scannedAt: Date.now(), unitId, fault: waiting?.fault ?? this.programmed(unitId, carrierId, arrival.attempt) };
    this.waiting.set(carrierId, visit);
    this.queue(() => this.scan(carrierId, visit));
  }

  /** The fault a trial programs for this visit of its unit's plate; a plate's later visits run clean. */
  private programmed(unitId: string | null, carrierId: string, attempt: unknown): string | null {
    const { programs } = this.settings;
    if (!programs || !unitId || !programs.of(unitId)) return null;
    const visit = programs.next(AREA.STATION, this.def.process, carrierId);
    return programs.strike(AREA.STATION, { unitId, attempt: typeof attempt === 'number' ? attempt : 1, visit, process: this.def.process });
  }

  /** How long one cycle takes for this unit: its trial's pace, else the station's own. */
  private cycleOf(unitId: string | null): number {
    const pace = this.settings.programs?.pace(unitId);
    return pace ? pace.stationSeconds * 1000 : this.settings.cycleMs;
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

  /**
   * The reader at the entry. A label it cannot read is tried again; after its
   * last try the station holds the plate and raises an alarm until a person
   * cleans or replaces the label, and the next read clears it.
   */
  private async scan(carrierId: string, visit: Visit): Promise<void> {
    if (visit.fault === STATION_FAULT.SCAN_MISSED) {
      visit.fault = null;
      for (let tried = 0; tried < SCAN_TRIES; tried++) {
        await this.event(MESSAGE.PRODUCT_ENTRY_SCAN, carrierId, { carrier_id: null, scan_data: null, scan_status: SCAN_STATUS.NO_READ });
      }
      const raised = await this.raise(this.profile.unreadable, false, carrierId, `${this.profile.unreadable.text} at the entry of ${this.def.machineId}`);
      await sleep(this.cycleOf(visit.unitId));
      await this.event(MESSAGE.PRODUCT_ENTRY_SCAN, carrierId, { scan_data: carrierId, scan_status: SCAN_STATUS.READ });
      await this.clear(raised, carrierId);
      return;
    }
    await this.event(MESSAGE.PRODUCT_ENTRY_SCAN, carrierId, { scan_data: carrierId, scan_status: SCAN_STATUS.READ });
  }

  /** Each of the job's files read from the share and checked against its hash: the first problem, else null. */
  private async unreadable(job: Job): Promise<string | null> {
    for (const artifact of job.recipe?.artifacts ?? []) {
      try {
        if (sha256(await this.settings.readFile(artifact.file_path)) !== artifact.sha256) return `${artifact.file_path} does not match its sha256`;
      } catch (err) {
        return `${artifact.file_path} could not be read: ${err instanceof Error ? err.message : String(err)}`;
      }
    }
    return null;
  }

  private async run(carrierId: string, job: Job, visit: Visit): Promise<void> {
    const unit = job.units[0];
    const { fault } = visit;
    const cycleMs = this.cycleOf(visit.unitId);
    const tag = { process_job_id: job.process_job_id };
    const ack = (result: string, reason: string | null, detail: string) =>
      this.event(MESSAGE.PROCESS_JOB_CREATE_ACK, carrierId, { result, reason_code: reason, detail, action_id: job.action_id ?? null, ...tag }, { respondingTo: job.message_id });
    const exit = (reason: string, to: string | null) =>
      this.event(MESSAGE.PRODUCT_EXIT, carrierId, { product_id: unit.product_id, ...tag, departure_reason: reason, destination_station_id: to });
    const takeOff = async (reason: string) => {
      await exit(reason, null);
      this.floor.leave(carrierId, this.def.process, false);
    };

    // 1. A BYPASS job, or a REJECT job at a station with no reject area: the carrier passes on untouched
    const rejectArea = this.def.attributes?.rejectArea === true;
    if (job.processing_mode === PROCESSING_MODE.BYPASS || (job.processing_mode === PROCESSING_MODE.REJECT && !rejectArea)) {
      await ack(ACK_RESULT.ACCEPTED, null, job.processing_mode === PROCESSING_MODE.REJECT ? 'No reject area here; bypassing' : 'Bypass recorded');
      await exit(DEPARTURE.BYPASS_TRANSFER, this.floor.nextStation(this.def.process));
      if (job.processing_mode === PROCESSING_MODE.REJECT || !visit.unitId) this.floor.carry(carrierId, this.def.process, cycleMs);
      else this.floor.leave(carrierId, this.def.process);
      return;
    }

    // 2. A REJECT job: the plate goes to the reject area, off the line
    if (job.processing_mode === PROCESSING_MODE.REJECT) {
      await ack(ACK_RESULT.ACCEPTED, null, 'Routing request accepted');
      await sleep(Math.min(cycleMs, EXIT_MS));
      await this.event(MESSAGE.REJECT_COMPLETE, carrierId, {
        action_id: job.action_id ?? null, process_job_id: job.process_job_id, location_id: `${this.def.machineId.toUpperCase()}-REJECT`,
      });
      log(LOG_EVENTS.STATION_JOB_DONE, { machineId: this.machineId, carrierId, rejected: true });
      this.floor.leave(carrierId, this.def.process, false);
      return;
    }

    // 3. A gluing station dispenses only from a liner the site accepted
    if (this.glue && !this.glue.approved) {
      log(LOG_EVENTS.STATION_JOB_FAILED, { machineId: this.machineId, carrierId, reason: MATERIAL_REASON.NOT_APPROVED });
      await ack(ACK_RESULT.REJECTED, MATERIAL_REASON.NOT_APPROVED, 'No accepted glue in its bay');
      return takeOff(DEPARTURE.REJECTED_ENTRY);
    }

    // 4. Read and check the job's files, then acknowledge
    const problem = fault === STATION_FAULT.RECIPE_UNAVAILABLE ? `${unit.product_id}: ${this.profile.refusal}` : await this.unreadable(job);
    if (problem) {
      log(LOG_EVENTS.STATION_JOB_FAILED, { machineId: this.machineId, carrierId, reason: problem });
      await ack(ACK_RESULT.REJECTED, REASON_CODE.RECIPE_UNAVAILABLE, problem);
      return takeOff(DEPARTURE.REJECTED_ENTRY);
    }
    await ack(ACK_RESULT.ACCEPTED, null, 'Job saved; files verified');

    // 5. Work the carrier, pausing or faulting where the trial says
    const orderId = unit.product_id;
    const recipe = { recipeId: job.recipe.recipe_id };
    const product = { ...tag, product_id: orderId };
    const startTs = new Date();
    log(LOG_EVENTS.STATION_JOB_QUEUED, { machineId: this.machineId, orderId, carrierId });
    await this.event(MESSAGE.PROCESS_START, carrierId, { ...product, recipe_version: job.recipe.recipe_version }, recipe);
    if (fault === STATION_FAULT.PAUSED) {
      const raised = await this.raise(this.profile.paused, false, carrierId, `${this.profile.paused.text} on ${orderId}`);
      await sleep(cycleMs);
      await this.clear(raised, carrierId);
    }
    await sleep(cycleMs);

    // 6. Report the end: a pass moves on, a fail or a fault is taken off, an abort goes round again
    const end = (status: string, outcome: string, code: number | null, payload: Record<string, unknown>) => {
      const stopTs = new Date();
      return this.event(MESSAGE.PROCESS_END, carrierId, {
        execution_status: status,
        outcome,
        consumed_lots: this.profile.consumed,
        artifacts: [],
        ...product,
        recipe_version: job.recipe.recipe_version,
        fail_reason_code: code,
        defect_catalog_version: code ? DEFECT_CATALOG_VERSION : null,
        start_ts: startTs.toISOString(),
        stop_ts: stopTs.toISOString(),
        duration_sec: Number(((stopTs.getTime() - startTs.getTime()) / 1000).toFixed(1)),
      }, { ...recipe, payload });
    };
    if (fault === STATION_FAULT.FAULT) {
      log(LOG_EVENTS.STATION_JOB_FAILED, { machineId: this.machineId, orderId, reason: this.profile.fault.code });
      const raised = await this.raise(this.profile.fault, true, carrierId, `${this.profile.fault.text} on ${orderId}`);
      await end(EXECUTION_STATUS.FAILED, PROCESS_OUTCOME.PENDING, null, {});
      await sleep(cycleMs);
      await exit(DEPARTURE.MANUAL_REMOVAL, null);
      await this.clear(raised, carrierId);
      return;
    }
    const failed = fault === STATION_FAULT.QUALITY_FAIL;
    const aborted = fault === STATION_FAULT.ABORTED;
    if (aborted) await end(EXECUTION_STATUS.ABORTED, PROCESS_OUTCOME.PENDING, null, {});
    else await end(EXECUTION_STATUS.COMPLETED, failed ? PROCESS_OUTCOME.FAIL : PROCESS_OUTCOME.PASS, failed ? this.profile.defect : 0, measured(this.def.process, failed));
    if (failed) {
      log(LOG_EVENTS.STATION_JOB_FAILED, { machineId: this.machineId, orderId, reason: this.profile.defect });
      return takeOff(DEPARTURE.MANUAL_REMOVAL);
    }
    if (aborted) {
      log(LOG_EVENTS.STATION_JOB_FAILED, { machineId: this.machineId, orderId, reason: STATION_FAULT.ABORTED });
      await exit(DEPARTURE.MANUAL_REMOVAL, null);
      this.floor.leave(carrierId, this.def.process);
      return;
    }
    await sleep(Math.min(cycleMs, EXIT_MS));
    await exit(DEPARTURE.NORMAL_TRANSFER, this.floor.nextStation(this.def.process));
    log(LOG_EVENTS.STATION_JOB_DONE, { machineId: this.machineId, orderId });
    this.floor.leave(carrierId, this.def.process);
  }

  /** Raise an alarm from the station's catalog; resolves with what clearing it needs. */
  private async raise(alarm: StationAlarm, causedStop: boolean, carrierId: string, text: string): Promise<RaisedAlarm> {
    const fields = {
      alarm_uuid: randomUUID(), alarm_code: alarm.code, alarm_catalog_version: this.profile.alarmCatalog, severity: alarm.severity, message: text, caused_stop: causedStop,
    };
    const raisedAt = new Date().toISOString();
    await this.event(MESSAGE.ALARM_OCCURRED, carrierId, { ...fields, active: true });
    return { fields, raisedAt };
  }

  /** Clear an alarm the station raised: its condition has gone. */
  private async clear({ fields, raisedAt }: RaisedAlarm, carrierId: string): Promise<void> {
    const cleared = { active: false, cleared_ts: new Date().toISOString(), triggered_ts: raisedAt, ack_ts: null, downtime_event_id: null };
    await this.event(MESSAGE.ALARM_CLEARED, carrierId, { ...fields, ...cleared });
  }
}
