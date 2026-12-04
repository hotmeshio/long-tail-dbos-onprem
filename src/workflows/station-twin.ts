import { DBOS } from '@dbos-inc/dbos-sdk';
import { Machines } from '@hotmeshio/long-tail';
import { conditional, type LTAccumulatorResult } from '@hotmeshio/long-tail-dbos';

import type { MachineRef } from '../activities/plan';
import { STATION_STATE, WORKFLOW, type StationState } from '../modules/constants';
import { twinWorkflowId } from './printer-twin';
import { STATION_WATCH, nextStationState } from './twin-watch';

type WatchItem = Machines.WatchItem;
type WatchResolution = Machines.WatchResolution;

export interface StationTwinInput {
  station: MachineRef;
  generation?: number;
  state?: StationState;
  resume?: StationState;
}

export interface StationTwinResult {
  machineId: string;
  state: StationState;
  stopped?: string;
  next?: string;
}

const STATES_PER_RUN = Number(process.env.TWIN_STATES_PER_RUN ?? 50);
const WATCH_TIMEOUT = '2d';

export function stationTwinRow(input: StationTwinInput, state: StationState) {
  const row = Machines.machineWatch(Machines.targetOf(input.station), STATION_WATCH[state], `${input.station.machineId} ${state}`);
  return { ...row, subtype: state };
}

/**
 * The twin of a station: the gantry, a gluer, a trimmer. One watch per state,
 * idling or working, servicing or offline, so the machine index and the
 * station's history show what it is doing and what it did, job by job.
 */
export async function stationTwin(input: StationTwinInput): Promise<StationTwinResult> {
  const generation = input.generation ?? 0;
  let state = input.state ?? STATION_STATE.IDLING;
  let resume = input.resume ?? state;

  for (let n = 0; n < STATES_PER_RUN; n++) {
    const signalKey = `${twinWorkflowId(input.station, generation)}-${n}-${state}`;
    const seen = await conditional<LTAccumulatorResult<WatchItem, WatchResolution>>(signalKey, {
      ...stationTwinRow(input, state),
      priority: 3,
      signalKey,
      accumulate: {},
      timeout: WATCH_TIMEOUT,
    });
    if (!seen) return { machineId: input.station.machineId, state, stopped: 'cancelled' };
    if (seen.refused) return { machineId: input.station.machineId, state, stopped: seen.reason ?? 'refused' };
    if (!seen.matched) continue;
    ({ state, resume } = nextStationState(state, resume, { matched: seen.matched }));
  }

  const next: StationTwinInput = { ...input, generation: generation + 1, state, resume };
  await DBOS.startWorkflow(stationTwinWorkflow, { workflowID: twinWorkflowId(input.station, generation + 1) })(next);
  return { machineId: input.station.machineId, state, next: twinWorkflowId(input.station, generation + 1) };
}

export const stationTwinWorkflow = DBOS.registerWorkflow(stationTwin, { name: WORKFLOW.STATION_TWIN });
