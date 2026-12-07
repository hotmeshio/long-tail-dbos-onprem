import { AsyncResource } from 'node:async_hooks';

import { DBOS, Error as DBOSErrors } from '@dbos-inc/dbos-sdk';
import { api } from '@hotmeshio/long-tail';

import { workflowBotId } from '../../config/workflow-bot';
import { log } from '../../lib/logger';
import { ESCALATION_STATUS, LOG_EVENTS, TWIN_RESTART_SKIP, twinWorkflowId } from '../../modules/constants';
import { readTwinSeat, type TwinSeat } from './twin-runs';

const SETTLE_MS = 1_000;
const SETTLE_TRIES = 5;
const RESTART_SPACING_MS = 5 * 60_000;

/** What every twin's input names. */
export interface TwinIdentity {
  machineId: string;
  generation?: number;
}

export interface TwinEnd {
  machineId: string;
  stopped: boolean;
}

type StartTwin = (workflowID: string, generation: number) => Promise<unknown>;

const restartedAt = new Map<string, number>();

/** The async context of site start, where a DBOS call belongs to no workflow run. */
const siteContext = new AsyncResource('twin-restart');
let held = false;

/** Leave failed twins down: the site is shutting down. */
export function holdTwinRestarts(): void {
  held = true;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** The machine's seat once the failed run has left it. Null while the failed run still holds it. */
async function awaitSeat(machineId: string, failed: string): Promise<TwinSeat | null> {
  for (let n = 0; n < SETTLE_TRIES; n++) {
    await wait(SETTLE_MS);
    const seat = await readTwinSeat(machineId);
    if (!seat.running || seat.workflowID !== failed) return seat;
  }
  return null;
}

/** Cancel the escalations a failed twin left open, so no order is bound to it. */
async function cancelOpenWaits(workflowId: string): Promise<number> {
  const listed = await api.escalations.getEscalationsByWorkflowId({ workflowId });
  if (listed.status >= 400) throw new Error(`read escalations: ${listed.error ?? listed.status}`);
  const { escalations = [] } = (listed.data ?? {}) as { escalations?: Array<{ id: string; status: string }> };
  const ids = escalations.filter((row) => row.status === ESCALATION_STATUS.PENDING).map((row) => row.id);
  if (ids.length === 0) return 0;
  const cancelled = await api.escalations.bulkCancel({ ids }, { userId: await workflowBotId() });
  if (cancelled.status >= 400) throw new Error(`cancel escalations: ${cancelled.error ?? cancelled.status}`);
  return ids.length;
}

/**
 * Put a machine's twin back after a run of it failed. The failed run's open
 * escalations are cancelled and the next generation starts. A machine whose
 * twin fails again within the spacing stays down until it is provisioned.
 */
export async function restartTwin(machineId: string, failed: string, start: StartTwin): Promise<void> {
  try {
    // 1. One restart per machine per spacing
    const last = restartedAt.get(machineId);
    if (last !== undefined && performance.now() - last < RESTART_SPACING_MS) {
      log(LOG_EVENTS.TWIN_RESTART_SKIPPED, { machineId, failed, reason: TWIN_RESTART_SKIP.FAILED_AGAIN });
      return;
    }
    restartedAt.set(machineId, performance.now());

    // 2. The failed run leaves the seat
    const seat = await awaitSeat(machineId, failed);
    if (!seat) {
      log(LOG_EVENTS.TWIN_RESTART_SKIPPED, { machineId, failed, reason: TWIN_RESTART_SKIP.STILL_RUNNING });
      return;
    }

    // 3. Its open escalations close
    const cancelled = await cancelOpenWaits(failed);

    // 4. The next generation starts, unless a twin already holds the seat
    if (!seat.running) await start(seat.workflowID, seat.generation);
    log(LOG_EVENTS.TWIN_RESTARTED, { machineId, failed, twin: seat.workflowID, cancelled });
  } catch (err) {
    log(LOG_EVENTS.TWIN_RESTART_FAILED, { machineId, failed, error: messageOf(err) });
  }
}

/**
 * Register a twin as a DBOS workflow that restarts when a run of it fails.
 * The new run starts from the machine's definition: `carried` names the input
 * fields a run hands to its next generation, which a restart leaves behind.
 */
export function registerTwin<I extends TwinIdentity>(
  twin: (input: I) => Promise<TwinEnd>,
  name: string,
  carried: ReadonlyArray<keyof I>,
) {
  const run = async (input: I): Promise<TwinEnd> => {
    try {
      return await twin(input);
    } catch (err) {
      if (!held && !(err instanceof DBOSErrors.DBOSWorkflowCancelledError)) {
        const failed = DBOS.workflowID ?? twinWorkflowId(input.machineId, input.generation ?? 0);
        log(LOG_EVENTS.TWIN_FAILED, { machineId: input.machineId, twin: failed, error: messageOf(err) });
        const fresh = Object.fromEntries(Object.entries(input).filter(([key]) => !carried.includes(key as keyof I))) as I;
        void siteContext.runInAsyncScope(() => restartTwin(input.machineId, failed, (workflowID, generation) =>
          DBOS.startWorkflow(workflow, { workflowID })({ ...fresh, generation })));
      }
      throw err;
    }
  };
  const workflow = DBOS.registerWorkflow(run, { name });
  return workflow;
}
