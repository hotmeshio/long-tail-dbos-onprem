import { DBOS } from '@dbos-inc/dbos-sdk';
import { Machines } from '@hotmeshio/long-tail';
import { conditional } from '@hotmeshio/long-tail-dbos';

import * as needActivities from '../../../activities/escalations/needs';
import { proxySteps } from '../../../lib/durable';
import { registerTwin } from '../twin-restart';
import { signBack } from '../sign-back';
import { ALARM_LEVEL, ROLE, ROW_TYPE, STATION_REPORT_EVERY, STATION_STATE, WORKFLOW, twinWorkflowId, type FleetId } from '../../../modules/constants';
import { nextStationState, type StationState } from './station-states';
import { ALARM_CLEARED, ALARM_ITEM, CRITICAL_ALARM, OFFLINE, ONLINE, latestAlarm, wakeKind, type WatchWake } from '../twin-watch';
import { stationFormFor } from './station-form';

const { loseNeedsOf } = proxySteps(needActivities);

const STATES_PER_RUN = Number(process.env.TWIN_STATES_PER_RUN ?? 50);
const SERVICE_TIMEOUT = '7d';

export interface StationTwinInput {
  siteId: string;
  fleetId: string;
  machineId: string;
  process: string;
  serialNumber: string;
  generation?: number;
  state?: StationState;
}

/** The states the twin watches the station in; a stopped station waits for a person instead. */
type WatchedState = Exclude<StationState, typeof STATION_STATE.FAULTED>;

/**
 * Only a critical alarm stops a station; a warning or info alarm is recorded
 * and the station keeps working. A twin still in servicing from a warning
 * returns to running within a minute.
 */
const UNTIL: Record<WatchedState, Machines.WatchCondition> = {
  [STATION_STATE.RUNNING]: { any: [CRITICAL_ALARM, OFFLINE] },
  [STATION_STATE.SERVICING]: { any: [CRITICAL_ALARM, OFFLINE, ALARM_CLEARED, { after: '1m' }] },
  [STATION_STATE.OFFLINE]: ONLINE,
};

/** What a stopped station waits on: a person signing it back. Resolved runs again, expired asks again, cancelled ends the twin. */
type ServiceWake = 'serviced' | 'again' | 'cancelled';


/** Watch the station in its current state until the state ends or the report period closes. */
function watchStation(key: string, input: StationTwinInput, state: WatchedState) {
  const target = Machines.targetOf({ siteId: input.siteId, fleetId: input.fleetId, machineId: input.machineId, role: ROLE.STATION });
  const row = Machines.machineWatch(
    target,
    { take: { alarm: ALARM_ITEM }, until: UNTIL[state] },
    `${input.machineId} is ${state}`,
  );
  return conditional<WatchWake>(key, {
    ...row,
    subtype: state,
    metadata: { ...row.metadata, serialNumber: input.serialNumber, process: input.process },
    formSchema: stationFormFor(state),
    signalKey: key,
    accumulate: {},
    timeout: STATION_REPORT_EVERY,
  });
}

/**
 * A stopped station waits for a person in station servicing, who signs it back
 * with its line and cell as they are now (signBack). Its plates wait on the
 * conveyor meanwhile: the site answers no scan from it.
 */
async function awaitService(key: string, input: StationTwinInput, code: string | null): Promise<ServiceWake> {
  const signed = await signBack<{ note?: string }>(key, input.fleetId as FleetId, input.machineId, {}, ({ defaults, refusal }) => ({
    role: ROLE.STATION_SERVICING,
    type: ROW_TYPE.SERVICE,
    subtype: STATION_STATE.FAULTED,
    description: `${input.machineId} needs servicing${refusal ? `: ${refusal}` : code ? `: ${code}` : ''}`,
    priority: 1,
    metadata: {
      siteId: input.siteId, fleetId: input.fleetId, machineId: input.machineId, serialNumber: input.serialNumber, process: input.process,
      ...(code ? { code } : {}), ...(refusal ? { refusal } : {}), machineState: STATION_STATE.FAULTED,
    },
    envelope: { formDefaults: defaults },
    timeout: SERVICE_TIMEOUT,
  }));
  if (signed === null) return 'cancelled';
  return signed ? 'serviced' : 'again';
}

/**
 * A station's twin: running, paused, stopped for servicing or offline. A
 * station that stops on a fatal alarm loses the plate it holds, whose unit
 * goes to automated reviewing, and waits for a person in station servicing.
 */
export async function stationTwin(input: StationTwinInput): Promise<{ machineId: string; stopped: boolean }> {
  const generation = input.generation ?? 0;
  const id = twinWorkflowId(input.machineId, generation);
  let state: StationState = input.state ?? STATION_STATE.RUNNING;
  let code: string | null = null;
  for (let n = 1; n <= STATES_PER_RUN; n++) {
    const key = `${id}-${n}-${state}`;
    if (state === STATION_STATE.FAULTED) {
      const serviced = await awaitService(key, input, code);
      if (serviced === 'cancelled') return { machineId: input.machineId, stopped: true };
      if (serviced === 'serviced') state = STATION_STATE.RUNNING;
      continue;
    }
    const wake = await watchStation(key, input, state);
    const kind = wakeKind(wake);
    let fatal = false;
    if (kind === 'alarm' && wake) {
      const alarm = latestAlarm(wake);
      fatal = alarm.level === ALARM_LEVEL.FATAL;
      code = alarm.code ?? 'station-fault';
      if (fatal) await loseNeedsOf(input.process, input.serialNumber, Machines.controllerName(input.siteId, input.fleetId), code);
    }
    const next = nextStationState(state, kind, fatal);
    if (!next) return { machineId: input.machineId, stopped: true };
    state = next;
  }
  const carried: StationTwinInput = { ...input, state, generation: generation + 1 };
  await DBOS.startWorkflow(stationTwinWorkflow, { workflowID: twinWorkflowId(input.machineId, generation + 1) })(carried);
  return { machineId: input.machineId, stopped: false };
}

export const stationTwinWorkflow = registerTwin(stationTwin, WORKFLOW.STATION_TWIN, ['state']);
