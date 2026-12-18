import { STATION_STATE } from '../../../modules/constants';
import type { StationState } from './station-states';

/** What ends the twin's watch in each state, for the person reading the row. */
const ENDS: Record<StationState, string> = {
  [STATION_STATE.RUNNING]: 'a critical alarm, the station going offline, or the hourly report',
  [STATION_STATE.SERVICING]: 'a minute passing, after which it runs again, a critical alarm, the station going offline, or the hourly report',
  [STATION_STATE.FAULTED]: 'a person signing the station back in station servicing, or the hourly report',
  [STATION_STATE.OFFLINE]: 'the station coming back online, or the hourly report',
};

/** The help a station's watch row carries: what the twin watches, and what ends it. The station moves on its own. */
export function stationFormFor(state: StationState): Record<string, unknown> {
  return {
    title: 'The twin is watching',
    'x-lt-help': [
      'The twin watches this {{metadata.process}} station while it is **{{escalation.subtype}}**.',
      '',
      `This row closes on ${ENDS[state]}, and the twin opens the next one. Plates are worked from the station's own queue.`,
    ].join('\n'),
    properties: {},
  };
}
