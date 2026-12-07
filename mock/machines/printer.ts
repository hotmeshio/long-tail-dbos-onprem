import { createHash } from 'node:crypto';

import { Machines, type FleetDef, type MachineDef, type MachineLink } from '@hotmeshio/long-tail';

import { log } from '../../src/lib/logger';
import { LIGHT_MODE, LOG_EVENTS, PRINT_PAUSED, PRINT_SPEED, PRINT_STOPPED, PRINTER_OP, type PrintSpeed } from '../../src/modules/constants';
import { JOB_STATUS, MockMachine, sleep, type MachineJob, type MachineSettings, type Reply } from './machine';

const { JOB_EVENT, LEVEL, OP, REPLY_STATUS, TRANSFER_FAILURE } = Machines;

const ARTIFACT_TIMEOUT_MS = 5_000;
const PROGRESS_STEPS = 4;
export const FILAMENT_OUT = 'filament-out';
const RUNOUT_PERCENT = 50;

/** The alarm a printer raises partway through its first job. */
export interface PrinterAlarm { code: string; percent: number }

export interface PrinterSettings extends MachineSettings {
  alarm?: PrinterAlarm;
  /** Prints one spool lasts. The print after the last one runs out partway, then the spool is reloaded. Unset, the spool never ends. */
  spoolPrints?: number;
  /** Prints left on the spool the printer starts with. Defaults to a full spool. */
  spoolLeft?: number;
}

/**
 * A printer that speaks the machine protocol and prints nothing: it takes a
 * dispatched job, checks the file it was pointed at, reports progress, and
 * reports each unit arrived when the job is done. Set to alarm, it stops its
 * first job partway, gives the job up, and clears the alarm a cycle later.
 * Given a spool, it runs out of filament the same way each time the spool ends.
 * It takes the commands a P1S takes: pause, resume and stop for the running
 * print, the print speed and the chamber light.
 */
export class MockPrinter extends MockMachine {
  private alarmed = false;
  private spoolLeft: number | undefined;
  private hold: { released: Promise<void>; release: () => void } | null = null;
  private speed: PrintSpeed = PRINT_SPEED.STANDARD;
  private light: string = LIGHT_MODE.ON;

  constructor(def: MachineDef, fleet: FleetDef, link: MachineLink, protected readonly settings: PrinterSettings) {
    super(def, fleet, link, settings, {
      online: LOG_EVENTS.PRINTER_ONLINE,
      queued: LOG_EVENTS.PRINTER_JOB_QUEUED,
      done: LOG_EVENTS.PRINTER_JOB_DONE,
      failed: LOG_EVENTS.PRINTER_JOB_FAILED,
    });
    this.spoolLeft = settings.spoolLeft ?? settings.spoolPrints;
  }

  protected async dispatch(args: Record<string, any>): Promise<Reply> {
    const { jobId, orderRef, recipe, units, artifact } = args;
    if (!jobId || !recipe?.id || !Array.isArray(units) || !units.length) {
      return { status: REPLY_STATUS.REFUSED, reason: 'missing jobId, recipe or units' };
    }
    if (this.jobs.has(jobId)) return { status: REPLY_STATUS.ACCEPTED, reason: 'job already queued' };
    if (!artifact?.url || !artifact?.sha256) return { status: REPLY_STATUS.REFUSED, reason: 'missing artifact' };
    const problem = await this.checkArtifact(artifact);
    if (problem) {
      log(LOG_EVENTS.PRINTER_JOB_FAILED, { jobId, reason: problem });
      return { status: REPLY_STATUS.FAILED, reason: problem };
    }
    const job: MachineJob = { jobId, orderRef, recipe, units, from: args.from ?? null, status: JOB_STATUS.QUEUED };
    this.jobs.set(jobId, job);
    await this.publishUnits(job, JOB_EVENT.QUEUED);
    await this.publishSnapshot();
    log(LOG_EVENTS.PRINTER_JOB_QUEUED, { jobId, units: units.length });
    this.schedule(job, () => this.print(job));
    return { status: REPLY_STATUS.ACCEPTED, reason: `queued ${jobId}` };
  }

  protected command(op: string, args: Record<string, any>): Promise<Reply> | null {
    switch (op) {
      case OP.PAUSE: return this.pause();
      case OP.RESUME: return this.resume();
      case OP.STOP: return this.stopPrint();
      case PRINTER_OP.PRINT_SPEED: return this.setSpeed(args.level);
      case PRINTER_OP.CHAMBER_LIGHT: return this.setLight(args.mode);
      default: return null;
    }
  }

  private running(): MachineJob | undefined {
    return this.openJobs().find((job) => job.status === JOB_STATUS.RUNNING);
  }

  /** Hold the running print at its next step, under a warning that lasts as long as the pause. */
  private async pause(): Promise<Reply> {
    const job = this.running();
    if (!job) return { status: REPLY_STATUS.REFUSED, reason: 'no print running' };
    if (this.hold) return { status: REPLY_STATUS.ACCEPTED, reason: `${job.jobId} already paused` };
    let release = () => {};
    const released = new Promise<void>((resolve) => { release = resolve; });
    this.hold = { released, release };
    await this.raiseAlarm(PRINT_PAUSED, PRINT_PAUSED, LEVEL.WARNING, `${job.jobId} paused`);
    return { status: REPLY_STATUS.ACCEPTED, reason: `paused ${job.jobId}` };
  }

  private async resume(): Promise<Reply> {
    const job = this.running();
    if (!job || !this.hold) return { status: REPLY_STATUS.REFUSED, reason: 'no paused print' };
    await this.letGo();
    return { status: REPLY_STATUS.ACCEPTED, reason: `resumed ${job.jobId}` };
  }

  /** End the running print: the job is given up under a warning, and the printer waits to be serviced. */
  private async stopPrint(): Promise<Reply> {
    const job = this.running();
    if (!job) return { status: REPLY_STATUS.REFUSED, reason: 'no print running' };
    this.jobs.delete(job.jobId);
    await this.letGo();
    return {
      status: REPLY_STATUS.ACCEPTED,
      reason: `stopped ${job.jobId}`,
      after: async () => this.schedule(job, () => this.giveUp(job, PRINT_STOPPED, LEVEL.WARNING)),
    };
  }

  private async letGo(): Promise<void> {
    if (!this.hold) return;
    this.hold.release();
    this.hold = null;
    await this.clearAlarm(PRINT_PAUSED);
  }

  private async setSpeed(level: unknown): Promise<Reply> {
    const speeds: readonly unknown[] = Object.values(PRINT_SPEED);
    if (!speeds.includes(level)) return { status: REPLY_STATUS.REFUSED, reason: `unknown speed ${String(level)}` };
    this.speed = level as PrintSpeed;
    return { status: REPLY_STATUS.ACCEPTED, reason: `speed ${this.speed}`, data: { level: this.speed } };
  }

  private async setLight(mode: unknown): Promise<Reply> {
    if (mode !== LIGHT_MODE.ON && mode !== LIGHT_MODE.OFF) return { status: REPLY_STATUS.REFUSED, reason: `unknown light mode ${String(mode)}` };
    this.light = mode;
    return { status: REPLY_STATUS.ACCEPTED, reason: `chamber light ${mode}`, data: { mode } };
  }

  /** The file is fetched and hashed before the job is accepted. Returns what is wrong with it, or null. */
  private async checkArtifact(artifact: { url: string; sha256: string }): Promise<string | null> {
    try {
      const response = await fetch(artifact.url, { signal: AbortSignal.timeout(ARTIFACT_TIMEOUT_MS) });
      if (!response.ok) return `artifact fetch ${response.status}`;
      const sha256 = createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex');
      return sha256 === artifact.sha256 ? null : 'artifact checksum mismatch';
    } catch (err) {
      return `artifact fetch failed: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  private async print(job: MachineJob): Promise<void> {
    if (!this.jobs.has(job.jobId)) return;
    job.status = JOB_STATUS.RUNNING;
    await this.publishUnits(job, JOB_EVENT.STARTED);
    await this.publishSnapshot();
    for (let step = 1; step <= PROGRESS_STEPS; step++) {
      await sleep(this.settings.cycleMs / PROGRESS_STEPS);
      await this.hold?.released;
      if (!this.jobs.has(job.jobId)) return;
      const percent = Math.round((step / PROGRESS_STEPS) * 100);
      if (step < PROGRESS_STEPS) await this.publishUnits(job, JOB_EVENT.PROGRESS, { percent });
      const code = this.stoppedBy(percent);
      if (code) return this.giveUp(job, code);
    }
    job.status = JOB_STATUS.DONE;
    if (this.faults(job)) {
      await this.publishUnits(job, JOB_EVENT.TRANSFER_FAILED, { failure: TRANSFER_FAILURE.JAM });
      await this.publishSnapshot();
      log(LOG_EVENTS.PRINTER_JOB_FAILED, { jobId: job.jobId, reason: TRANSFER_FAILURE.JAM });
      return;
    }
    this.cycles += job.units.length;
    if (this.spoolLeft !== undefined) this.spoolLeft--;
    await this.publishUnits(job, JOB_EVENT.ARRIVED, { peer: job.from });
    await this.publishSnapshot();
    log(LOG_EVENTS.PRINTER_JOB_DONE, { jobId: job.jobId, units: job.units.length });
  }

  /** The alarm that stops the print at this percent, or null. */
  private stoppedBy(percent: number): string | null {
    const { alarm } = this.settings;
    if (alarm && !this.alarmed && percent >= alarm.percent) {
      this.alarmed = true;
      return alarm.code;
    }
    return this.spoolLeft === 0 && percent >= RUNOUT_PERCENT ? FILAMENT_OUT : null;
  }

  private async giveUp(job: MachineJob, code: string, level: string = LEVEL.CRITICAL): Promise<void> {
    this.jobs.delete(job.jobId);
    await this.raiseAlarm(code, code, level, `${code} during ${job.jobId}`);
    await this.publishUnits(job, JOB_EVENT.WITHDRAWN, { reason: code });
    await this.publishSnapshot();
    log(LOG_EVENTS.PRINTER_JOB_FAILED, { jobId: job.jobId, reason: code });
    await sleep(this.settings.cycleMs);
    if (code === FILAMENT_OUT) this.spoolLeft = this.settings.spoolPrints;
    await this.clearAlarm(code);
  }
}
