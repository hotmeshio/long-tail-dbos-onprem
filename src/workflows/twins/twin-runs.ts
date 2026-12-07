import { DBOS, StatusString } from '@dbos-inc/dbos-sdk';

import { twinWorkflowId } from '../../modules/constants';

/** One run of a machine's twin as DBOS holds it. */
export interface TwinRun {
  workflowID: string;
  status: string;
}

const HELD = new Set<string>([StatusString.PENDING, StatusString.ENQUEUED, StatusString.DELAYED, StatusString.SUSPENDED]);
const RECENT_RUNS = 5;

/** The generation a run's id names. Null when the id belongs to another machine. */
export function generationOf(machineId: string, workflowID: string): number | null {
  const first = twinWorkflowId(machineId);
  if (workflowID === first) return 0;
  const later = workflowID.startsWith(`${first}-g`) ? workflowID.slice(first.length + 2) : '';
  return /^[1-9]\d*$/.test(later) ? Number(later) : null;
}

/** The twin that speaks for a machine: the one running, or the one to start. */
export interface TwinSeat {
  workflowID: string;
  generation: number;
  running: boolean;
}

/**
 * A machine's twin seat. A machine with no twin starts generation 0. A machine
 * whose latest twin has ended starts the generation after it.
 */
export function twinSeat(machineId: string, runs: TwinRun[]): TwinSeat {
  let latest: { generation: number; status: string } | null = null;
  for (const run of runs) {
    const generation = generationOf(machineId, run.workflowID);
    if (generation !== null && (!latest || generation > latest.generation)) latest = { generation, status: run.status };
  }
  const running = latest !== null && HELD.has(latest.status);
  const generation = latest ? latest.generation + (running ? 0 : 1) : 0;
  return { workflowID: twinWorkflowId(machineId, generation), generation, running };
}

/** Read the machine's first twin run and its newest later ones, and name its twin seat. */
export async function readTwinSeat(machineId: string): Promise<TwinSeat> {
  const first = twinWorkflowId(machineId);
  const opening = await DBOS.getWorkflowStatus(first);
  const later = await DBOS.listWorkflows({
    workflow_id_prefix: `${first}-g`, sortDesc: true, limit: RECENT_RUNS, loadInput: false, loadOutput: false,
  });
  return twinSeat(machineId, [...(opening ? [opening] : []), ...later]);
}
