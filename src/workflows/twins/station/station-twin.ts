import { DBOS } from '@dbos-inc/dbos-sdk';
import { Machines } from '@hotmeshio/long-tail';
import { conditional } from '@hotmeshio/long-tail-dbos';

import * as needActivities from '../../../activities/escalations/needs';
import { proxySteps } from '../../../lib/durable';
import { registerTwin } from '../twin-restart';
import { ALARM_LEVEL, ROLE, STATION_REPORT_EVERY, STATION_STATE, WORKFLOW, twinWorkflowId } from '../../../modules/constants';
import { nextStationState, type StationState } from './station-states';
import { ALARM, ALARM_CLEARED, ALARM_ITEM, OFFLINE, ONLINE, PRESENCE_ITEM, latestAlarm, wakeKind, type WatchWake } from '../twin-watch';

const { loseNeedsOf } = proxySteps(needActivities);

const STATES_PER_RUN = Number(process.env.TWIN_STATES_PER_RUN ?? 50);

export interface StationTwinInput {
  siteId: string;
  fleetId: string;
  machineId: string;
  process: string;
  serialNumber: string;
  generation?: number;
  state?: StationState;
}

const UNTIL = {
  [STATION_STATE.RUNNING]: { any: [ALARM, OFFLINE] },
  [STATION_STATE.SERVICING]: { any: [ALARM_CLEARED, OFFLINE] },
  [STATION_STATE.OFFLINE]: ONLINE,
};

const DESCRIPTION = {
  [STATION_STATE.RUNNING]: 'is running',
  [STATION_STATE.SERVICING]: 'has an alarm raised',
  [STATION_STATE.OFFLINE]: 'is offline',
};

/** Watch the station in its current state until the state ends or the report period closes. */
function watchStation(key: string, input: StationTwinInput, state: StationState) {
  const target = Machines.targetOf({ siteId: input.siteId, fleetId: input.fleetId, machineId: input.machineId, role: ROLE.STATIONS });
  const row = Machines.machineWatch(
    target,
    { take: { alarm: ALARM_ITEM, presence: PRESENCE_ITEM }, until: UNTIL[state] },
    `Station ${input.serialNumber} ${DESCRIPTION[state]}.`,
  );
  return conditional<WatchWake>(key, {
    ...row,
    subtype: state,
    metadata: { ...row.metadata, serialNumber: input.serialNumber, process: input.process },
    signalKey: key,
    accumulate: {},
    timeout: STATION_REPORT_EVERY,
  });
}

/**
 * A station's twin: running, in service or offline. A station that stops on a
 * fatal alarm loses the plate it holds, and the plate's order prints again.
 */
export async function stationTwin(input: StationTwinInput): Promise<{ machineId: string; stopped: boolean }> {
  const generation = input.generation ?? 0;
  const id = twinWorkflowId(input.machineId, generation);
  let state: StationState = input.state ?? STATION_STATE.RUNNING;
  for (let n = 1; n <= STATES_PER_RUN; n++) {
    const wake = await watchStation(`${id}-${n}-${state}`, input, state);
    const kind = wakeKind(wake);
    if (kind === 'alarm' && wake) {
      const alarm = latestAlarm(wake);
      if (alarm.level === ALARM_LEVEL.FATAL) {
        await loseNeedsOf(input.process, input.serialNumber, Machines.controllerName(input.siteId, input.fleetId), alarm.code ?? 'station-fault');
      }
    }
    const next = nextStationState(state, kind);
    if (!next) return { machineId: input.machineId, stopped: true };
    state = next;
  }
  const carried: StationTwinInput = { ...input, state, generation: generation + 1 };
  await DBOS.startWorkflow(stationTwinWorkflow, { workflowID: twinWorkflowId(input.machineId, generation + 1) })(carried);
  return { machineId: input.machineId, stopped: false };
}

export const stationTwinWorkflow = registerTwin(stationTwin, WORKFLOW.STATION_TWIN, ['state']);
