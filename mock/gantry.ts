import { randomBytes } from 'node:crypto';

import { Machines, type FleetDef, type MachineDef, type MachineLink } from '@hotmeshio/long-tail';

import { log } from '../src/lib/logger';
import { GANTRY_OP, LOG_EVENTS } from '../src/modules/constants';
import type { Floor } from './floor';
import { MockMachine, sleep, type MachineSettings, type Reply } from './machine';

const { REPLY_STATUS } = Machines;

const OPS: readonly string[] = Object.values(GANTRY_OP);
const PLATE_PREFIX = 'PL-';

export interface GantrySettings extends MachineSettings {
  /** How many moves it refuses before it takes one. */
  refuses?: number;
  /** The serial of the next blank plate. */
  mintPlate?: () => string;
}

const mintPlate = () => `${PLATE_PREFIX}${randomBytes(3).toString('hex').toUpperCase()}`;

/**
 * The gantry over the printer row: it moves plates and takes no dispatch.
 * Asked to unload a printer, it lifts the plate with the printed frame onto
 * the conveyor; asked to load one, it sets a blank plate on the bed and says
 * which. It takes the command at once, says it is preparing, and answers
 * again when the plate is down.
 */
export class MockGantry extends MockMachine {
  private at: string | null = null;
  private refused = 0;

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

  protected async dispatch(): Promise<Reply> {
    return { status: REPLY_STATUS.REFUSED, reason: `the gantry moves plates; ask it to ${OPS.join(' or ')}` };
  }

  protected command(op: string, args: Record<string, any>, cmdId: string): Promise<Reply> | null {
    if (!OPS.includes(op)) return null;
    return Promise.resolve(this.take(op, args, cmdId));
  }

  private take(op: string, args: Record<string, any>, cmdId: string): Reply {
    const { printer } = args;
    const plateSerial = op === GANTRY_OP.LOAD_PLATE ? (this.settings.mintPlate ?? mintPlate)() : args.plateSerial;
    if (typeof printer !== 'string' || typeof plateSerial !== 'string') {
      return { status: REPLY_STATUS.REFUSED, reason: `${op} needs printer${op === GANTRY_OP.UNLOAD_PLATE ? ' and plateSerial' : ''}` };
    }
    if (this.refused < (this.settings.refuses ?? 0)) {
      this.refused += 1;
      log(LOG_EVENTS.GANTRY_MOVE_FAILED, { op, printer, reason: 'refused' });
      return { status: REPLY_STATUS.REFUSED, reason: `${op} at ${printer} refused` };
    }
    const move = async () => {
      this.work = this.work.then(() => this.move(op, printer, plateSerial, cmdId)).catch((err) => {
        log(LOG_EVENTS.GANTRY_MOVE_FAILED, { op, printer, reason: err instanceof Error ? err.message : String(err) });
      });
    };
    return { status: REPLY_STATUS.ACCEPTED, reason: `${op} at ${printer}`, preparing: true, after: move };
  }

  private async move(op: string, printer: string, plateSerial: string, cmdId: string): Promise<void> {
    log(LOG_EVENTS.GANTRY_MOVE_STARTED, { op, printer, plateSerial });
    await sleep(this.settings.cycleMs);
    this.at = printer;
    this.cycles += 1;
    await this.publishSnapshot();
    const loaded = op === GANTRY_OP.LOAD_PLATE;
    await this.answerLater(cmdId, { status: REPLY_STATUS.COMPLETED, reason: `${op} ${plateSerial} at ${printer} done`, ...(loaded ? { data: { plateSerial } } : {}) });
    log(LOG_EVENTS.GANTRY_MOVE_DONE, { op, printer, plateSerial });
    if (!loaded) this.floor.enter(plateSerial);
  }
}
