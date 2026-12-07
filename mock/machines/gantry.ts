import { randomBytes } from 'node:crypto';

import { Machines, type FleetDef, type MachineDef, type MachineLink } from '@hotmeshio/long-tail';

import { log } from '../../src/lib/logger';
import { GANTRY_EVENT, GANTRY_FAIL, GANTRY_OP, GANTRY_READY_REPORT, GANTRY_REPORT, LOG_EVENTS } from '../../src/modules/constants';
import type { Floor } from '../floor';
import { MockMachine, sleep, type MachineSettings, type Reply } from './machine';

const { REPLY_STATUS } = Machines;

const MOVES: readonly string[] = [GANTRY_OP.UNLOAD_PLATE, GANTRY_OP.LOAD_PLATE, GANTRY_OP.SWAP_PLATE];
const PLATE_PREFIX = 'PL-';

export interface GantrySettings extends MachineSettings {
  /** How many moves it refuses before it takes one. */
  refuses?: number;
  /** How many pickups find no part on the bed before one finds a plate. */
  emptyBeds?: number;
  /** The serial of the next blank plate. */
  mintPlate?: () => string;
}

/** One visit to a printer: the plate it lifts off, the blank plate it sets down, or both. */
interface Visit {
  op: string;
  printer: string;
  picked: string | null;
  placed: string | null;
}

const mintPlate = () => `${PLATE_PREFIX}${randomBytes(3).toString('hex').toUpperCase()}`;

/**
 * The gantry over the printer row: it moves plates and takes no dispatch.
 * Asked to unload a printer, it lifts the plate with the printed frame onto
 * the conveyor; asked to load one, it sets a blank plate on the bed and says
 * which; asked to swap, it does both in one visit. It takes the command at
 * once, says it is preparing, reports each milestone of the move, and answers
 * again when the plate is down. A move asked for while another runs is queued
 * behind it, and the gantry reports itself ready whenever it is free.
 */
export class MockGantry extends MockMachine {
  private at: string | null = null;
  private refused = 0;
  private emptied = 0;
  private moving = 0;

  constructor(def: MachineDef, fleet: FleetDef, link: MachineLink, protected readonly settings: GantrySettings, private readonly floor: Floor) {
    super(def, fleet, link, settings, {
      online: LOG_EVENTS.GANTRY_ONLINE,
      queued: LOG_EVENTS.GANTRY_MOVE_STARTED,
      done: LOG_EVENTS.GANTRY_MOVE_DONE,
      failed: LOG_EVENTS.GANTRY_MOVE_FAILED,
    });
  }

  /** The printer it last stopped over. */
  get position(): string | null {
    return this.at;
  }

  async start(): Promise<void> {
    await super.start();
    await this.publishReady();
  }

  protected async dispatch(): Promise<Reply> {
    return { status: REPLY_STATUS.REFUSED, reason: `the gantry moves plates; ask it to ${MOVES.slice(0, -1).join(', ')} or ${MOVES.at(-1)}` };
  }

  protected command(op: string, args: Record<string, any>, cmdId: string): Promise<Reply> | null {
    if (op === GANTRY_OP.COMM_CHECK) return Promise.resolve(this.check());
    if (!MOVES.includes(op)) return null;
    return Promise.resolve(this.take(op, args, cmdId));
  }

  private check(): Reply {
    const ready = this.moving === 0;
    return { status: REPLY_STATUS.ACCEPTED, reason: ready ? 'the gantry is ready' : 'the gantry is at work', data: { ready, position: this.at } };
  }

  private take(op: string, args: Record<string, any>, cmdId: string): Reply {
    const { printer } = args;
    const picks = op !== GANTRY_OP.LOAD_PLATE;
    const places = op === GANTRY_OP.LOAD_PLATE || (op === GANTRY_OP.SWAP_PLATE && args.reload !== false);
    if (typeof printer !== 'string' || (picks && typeof args.plateSerial !== 'string')) {
      return { status: REPLY_STATUS.REFUSED, reason: `${op} needs printer${picks ? ' and plateSerial' : ''}` };
    }
    if (this.refused < (this.settings.refuses ?? 0)) {
      this.refused += 1;
      log(LOG_EVENTS.GANTRY_MOVE_FAILED, { op, printer, reason: 'refused' });
      return { status: REPLY_STATUS.REFUSED, reason: `${op} at ${printer} refused` };
    }
    const visit: Visit = { op, printer, picked: picks ? args.plateSerial : null, placed: places ? (this.settings.mintPlate ?? mintPlate)() : null };
    const move = async () => {
      this.work = this.work.then(() => this.move(visit, cmdId)).catch((err) => {
        log(LOG_EVENTS.GANTRY_MOVE_FAILED, { op, printer, reason: err instanceof Error ? err.message : String(err) });
      }).finally(() => this.release());
    };
    const queued = this.moving++ > 0;
    return { status: REPLY_STATUS.ACCEPTED, reason: `${op} at ${printer}${queued ? ' queued' : ''}`, preparing: true, after: move };
  }

  private async move(visit: Visit, cmdId: string): Promise<void> {
    const { op, printer, picked, placed } = visit;
    const plateSerial = picked ?? placed;
    log(LOG_EVENTS.GANTRY_MOVE_STARTED, { op, printer, plateSerial });
    const milestones = [
      ...(picked ? [[GANTRY_EVENT.PLATE_PICKED, picked], [GANTRY_EVENT.PLATE_ON_CONVEYOR, picked]] : []),
      ...(placed ? [[GANTRY_EVENT.BLANK_PLATE_PLACED, placed]] : []),
    ];
    const step = this.settings.cycleMs / milestones.length;
    if (picked && this.emptied < (this.settings.emptyBeds ?? 0)) {
      this.emptied += 1;
      await sleep(step);
      this.at = printer;
      log(LOG_EVENTS.GANTRY_MOVE_FAILED, { op, printer, reason: GANTRY_FAIL.NO_PART_ON_BED });
      return this.answerLater(cmdId, { status: REPLY_STATUS.FAILED, reason: `no part on the bed at ${printer}`, code: GANTRY_FAIL.NO_PART_ON_BED });
    }
    for (const [index, [event_code, serial]] of milestones.entries()) {
      await sleep(step);
      this.at = printer;
      await this.publishReport(GANTRY_REPORT, { event_code, event_sequence: index + 1, printer, plateSerial: serial });
    }
    this.cycles += 1;
    await this.publishSnapshot();
    await this.answerLater(cmdId, { status: REPLY_STATUS.COMPLETED, reason: `${op} ${plateSerial} at ${printer} done`, ...(placed ? { data: { plateSerial: placed } } : {}) });
    log(LOG_EVENTS.GANTRY_MOVE_DONE, { op, printer, plateSerial });
    if (picked) this.floor.enter(picked);
  }

  /** One move is over; with none queued behind it the gantry is free. */
  private async release(): Promise<void> {
    this.moving -= 1;
    if (this.moving === 0) await this.publishReady();
  }

  private publishReady(): Promise<void> {
    return this.publishReport(GANTRY_READY_REPORT, { ready: true, position: this.at });
  }
}
