import { randomUUID } from 'node:crypto';

import { DEPARTURE, GANTRY_MODE, MESSAGE, PLACE_RESULT, SCAN_STATUS, SEVERITY } from '../../src/fleets/spec';
import { ACTION_TYPE } from '../../src/fleets/gantry/encode';
import { log } from '../../src/lib/logger';
import { GANTRY_ALARM, LOG_EVENTS } from '../../src/modules/constants';
import { GANTRY_FAULT } from '../../src/trials';
import type { Floor } from '../floor';
import { sleep } from './machine';
import type { Nest, PrintedPlate } from './gantry-nest';

const ALARM_CATALOG_VERSION = '1';
const MAGAZINE = 'MAG-01';
const NEST = 'NEST-01';
const REFILL = 'refill';

/** One action as the site sent it in `schedule_gantry`. */
export interface GantryAction {
  messageId: string;
  actionId: string;
  type: string;
  printerId: string;
  location: string;
  /** Where the printer sits in the rack; the gantry goes there, as it keeps no map of printers. */
  cubby: { row: number; column: number; side: number } | null;
  /** The finished print an unload clears, which names its unit; for a load, the need it fills. */
  jobId: string;
  unitId: string | null;
  expected: string | null;
  /** Unload only: seat a blank in the same visit when the nest has one. */
  allowSwap: boolean;
  /** The fault the trial programs for this move, if any. */
  fault: string | null;
}

/** Half an action's time, at the unit's pace. */
export interface WorkClock { stepMs: (unitId: string | null) => number }

type Publish = (name: string, fields: Record<string, unknown>) => Promise<string>;
type Mode = typeof GANTRY_MODE[keyof typeof GANTRY_MODE];

/**
 * What the gantry does with one action, and with its nest. An unload needs an
 * empty slot for the printed plate, so a full nest is released first; it
 * seats a blank when one is left (`product_placed`, swap), and otherwise
 * leaves the bed bare (`product_unload`, unload). A load needs a blank, so an
 * empty nest is released and refilled first. A release sets every printed
 * plate on the outfeed, oldest first, then refills from the magazine; it
 * waits until the gantry knows which plates it holds.
 */
export class GantryWork {
  mode: Mode = GANTRY_MODE.IDLE;
  current: Record<string, unknown> | null = null;
  /** A plate the gantry still grips: one it held when it jammed, until the next action. */
  gripper: string | null = null;
  /** The printer it last stopped over. */
  at: string | null = null;
  private known: Promise<void> = Promise.resolve();
  private learn: () => void = () => undefined;

  constructor(
    private readonly nest: Nest, private readonly floor: Floor, private readonly clock: WorkClock,
    private readonly publish: Publish, private readonly crash: () => Promise<void>,
  ) {}

  /** The gantry came back without its memory: a release waits until the site restores the plates' names. */
  forget(): void {
    this.nest.forget();
    this.known = new Promise<void>((done) => { this.learn = done; });
  }

  restore(plates: PrintedPlate[]): void {
    this.nest.restore(plates);
    this.learn();
  }

  async run(action: GantryAction): Promise<void> {
    this.gripper = null;
    this.current = { action_id: action.actionId, action_type: action.type, printer_location: action.location, stage: 'queued' };
    try {
      if (action.type === ACTION_TYPE.LOAD) await this.load(action);
      else await this.unload(action);
    } finally {
      this.current = null;
      this.mode = GANTRY_MODE.IDLE;
    }
  }

  /** 1. A load seats a blank and reads it, refilling first when the nest has none. */
  private async load(action: GantryAction): Promise<void> {
    if (this.nest.blanks() === 0) await this.releaseNest('empty');
    await this.travel(action);
    const placed = this.nest.takeBlank();
    await this.placed(action, ACTION_TYPE.LOAD, placed, null);
    log(LOG_EVENTS.GANTRY_MOVE_DONE, { action: action.type, printer: action.location, picked: null, placed });
  }

  /** 2. An unload takes the printed plate into the nest and seats a blank when it has one. */
  private async unload(action: GantryAction): Promise<void> {
    if (this.nest.free() === 0) await this.releaseNest('full');
    await this.travel(action);

    // No part on the bed: nothing moves (CR-17)
    if (action.fault === GANTRY_FAULT.EMPTY_BED) {
      await this.alarm(action, GANTRY_ALARM.NO_PART, SEVERITY.WARNING, `No part on the plate at ${action.location}`, null);
      log(LOG_EVENTS.GANTRY_MOVE_FAILED, { action: action.type, printer: action.location, reason: GANTRY_ALARM.NO_PART });
      return;
    }
    const picked = action.fault === GANTRY_FAULT.WRONG_TRAY ? `${action.expected}-MISREAD` : action.expected!;
    if (action.fault === GANTRY_FAULT.ALARM) {
      this.gripper = picked;
      await this.alarm(action, GANTRY_ALARM.JAM, SEVERITY.CRITICAL, `Gantry jammed at ${action.location}`, picked);
      log(LOG_EVENTS.GANTRY_MOVE_FAILED, { action: action.type, printer: action.location, reason: GANTRY_ALARM.JAM });
      return;
    }

    // The printed plate into the nest; a blank onto the bed when one is left
    await sleep(this.clock.stepMs(action.unitId));
    const swap = action.allowSwap && this.nest.blanks() > 0;
    this.nest.takePrinted({ carrierId: picked, actionId: action.actionId, processJobId: action.jobId, productId: action.unitId });
    this.current = { ...this.current, stage: 'unloaded' };
    await this.publish(MESSAGE.PRODUCT_UNLOAD, {
      ...this.where(action), process_job_id: action.jobId, carrier_id: picked, action_type: swap ? ACTION_TYPE.SWAP : ACTION_TYPE.UNLOAD,
    });
    const placed = swap ? this.nest.takeBlank() : null;
    if (placed) await this.placed(action, ACTION_TYPE.SWAP, placed, picked);
    log(LOG_EVENTS.GANTRY_MOVE_DONE, { action: action.type, printer: action.location, picked, placed });

    // A trial's restart strikes with the plate in the nest
    if (action.fault === GANTRY_FAULT.RESTART) await this.crash();
  }

  /** The nest onto the outfeed, oldest first, then blanks from the magazine. */
  async releaseNest(why: string): Promise<void> {
    this.mode = GANTRY_MODE.RELEASING;
    await this.known;
    const printed = this.nest.printed();
    await sleep(this.clock.stepMs(printed[0]?.productId ?? null));
    for (const plate of this.nest.release()) {
      await this.publish(MESSAGE.PRODUCT_EXIT, {
        process_job_id: plate.processJobId, product_id: plate.productId, carrier_id: plate.carrierId,
        departure_reason: DEPARTURE.NORMAL_TRANSFER, destination_station_id: this.floor.firstStation(),
      });
      if (plate.carrierId) this.floor.enter(plate.carrierId);
    }
    log(LOG_EVENTS.GANTRY_NEST_RELEASED, { why, plates: printed.length });

    this.mode = GANTRY_MODE.REFILLING;
    const refill = { action_type: REFILL, refill_reason: why, location_id: MAGAZINE, destination_id: NEST };
    await this.publish(MESSAGE.GANTRY_AUTO_START, refill);
    await sleep(this.clock.stepMs(null));
    const added = this.nest.refill();
    await this.publish(MESSAGE.GANTRY_AUTO_COMPLETE, { ...refill, quantity: added });
    log(LOG_EVENTS.GANTRY_NEST_REFILLED, { blanks: this.nest.blanks(), added });
    this.mode = GANTRY_MODE.IDLE;
  }

  private async travel(action: GantryAction): Promise<void> {
    this.mode = GANTRY_MODE.WORKING;
    this.current = { ...this.current, stage: 'moving' };
    log(LOG_EVENTS.GANTRY_MOVE_STARTED, { action: action.type, printer: action.location });
    await sleep(this.clock.stepMs(action.unitId));
    this.at = action.location;
  }

  private where(action: GantryAction) {
    return { action_id: action.actionId, printer_id: action.printerId, printer_location: action.location };
  }

  /** The plate seated and read: the action's closing report, and the gantry free for the next. */
  private placed(action: GantryAction, type: string, placed: string, unloaded: string | null): Promise<string> {
    this.current = { ...this.current, stage: 'placed' };
    return this.publish(MESSAGE.PRODUCT_PLACED, {
      ...this.where(action), process_job_id: action.jobId, action_type: type,
      carrier_id: placed, unloaded_carrier_id: unloaded, scan_data: placed, scan_status: SCAN_STATUS.READ, result: PLACE_RESULT.PASS, reason_code: null,
    });
  }

  /** An alarm raised against the action and cleared once a person would have seen it; it names the plate held, if any. */
  private async alarm(action: GantryAction, code: string, severity: string, text: string, carrierId: string | null): Promise<void> {
    const fields = {
      action_id: action.actionId, alarm_uuid: randomUUID(), alarm_code: code, alarm_catalog_version: ALARM_CATALOG_VERSION, severity,
      message: text, caused_stop: true, carrier_id: carrierId,
    };
    const raisedAt = new Date().toISOString();
    await this.publish(MESSAGE.ALARM_OCCURRED, { ...fields, active: true });
    await this.publish(MESSAGE.ALARM_CLEARED, { ...fields, active: false, cleared_ts: new Date().toISOString(), triggered_ts: raisedAt, ack_ts: null, downtime_event_id: null });
  }
}
