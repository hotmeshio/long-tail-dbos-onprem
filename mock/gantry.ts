import { Machines, type FleetDef, type MachineDef, type MachineLink } from '@hotmeshio/long-tail';

import { log } from '../src/lib/logger';
import { GANTRY_OP, LOG_EVENTS } from '../src/modules/constants';
import { JOB_STATUS, MockMachine, sleep, type MachineJob, type MachineSettings, type Reply } from './machine';

const { JOB_EVENT, JOB_RESULT, REPLY_STATUS } = Machines;

const OPS: readonly string[] = Object.values(GANTRY_OP);

/**
 * The cell's gantry: it moves plates and takes no dispatch. Asked to unload a
 * printer, it lifts the plate with the printed frame onto the conveyor; asked
 * to load one, it sets a blank plate on the bed. It takes the command at once,
 * says it is preparing, reports the move as a job, and answers again when the
 * plate is down.
 */
export class MockGantry extends MockMachine {
  constructor(def: MachineDef, fleet: FleetDef, link: MachineLink, settings: MachineSettings) {
    super(def, fleet, link, settings, {
      online: LOG_EVENTS.GANTRY_ONLINE,
      queued: LOG_EVENTS.GANTRY_MOVE_STARTED,
      done: LOG_EVENTS.GANTRY_MOVE_DONE,
      failed: LOG_EVENTS.GANTRY_MOVE_FAILED,
    });
  }

  protected async dispatch(): Promise<Reply> {
    return { status: REPLY_STATUS.REFUSED, reason: 'the gantry moves plates; ask it to unload-plate or load-plate' };
  }

  protected command(op: string, args: Record<string, any>, cmdId: string): Promise<Reply> | null {
    if (!OPS.includes(op)) return null;
    const { printer, plateId } = args;
    if (typeof printer !== 'string' || typeof plateId !== 'string') {
      return Promise.resolve({ status: REPLY_STATUS.REFUSED, reason: `${op} needs printer and plateId` });
    }
    const job: MachineJob = {
      jobId: `${op}-${plateId}`, orderRef: plateId, recipe: { id: op, version: '1' },
      units: [{ unitId: plateId, carrierId: plateId }], from: printer, status: JOB_STATUS.QUEUED,
    };
    this.jobs.set(job.jobId, job);
    return Promise.resolve({ status: REPLY_STATUS.ACCEPTED, reason: `${op} ${plateId} at ${printer}`, preparing: true, after: async () => this.schedule(job, () => this.move(job, op, cmdId)) });
  }

  private async move(job: MachineJob, op: string, cmdId: string): Promise<void> {
    job.status = JOB_STATUS.RUNNING;
    const startedAt = new Date();
    log(LOG_EVENTS.GANTRY_MOVE_STARTED, { op, plateId: job.orderRef, printer: job.from });
    await this.publishUnits(job, JOB_EVENT.STARTED);
    await this.publishSnapshot();
    await sleep(this.settings.cycleMs);
    job.status = JOB_STATUS.DONE;
    this.cycles += 1;
    const endedAt = new Date();
    await this.publishUnits(job, JOB_EVENT.FINISHED, {
      result: JOB_RESULT.OK, reason: null, measurements: [], materials: [],
      startedAt: startedAt.toISOString(), endedAt: endedAt.toISOString(), durationMs: endedAt.getTime() - startedAt.getTime(),
    });
    this.jobs.delete(job.jobId);
    await this.publishSnapshot();
    await this.answerLater(cmdId, { status: REPLY_STATUS.COMPLETED, reason: `${op} ${job.orderRef} done` });
    log(LOG_EVENTS.GANTRY_MOVE_DONE, { op, plateId: job.orderRef, printer: job.from });
  }
}
