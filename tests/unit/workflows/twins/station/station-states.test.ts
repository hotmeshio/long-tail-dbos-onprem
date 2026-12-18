import { describe, expect, it } from 'vitest';

import { STATION_STATE } from '../../../../../src/modules/constants';
import { nextStationState } from '../../../../../src/workflows/twins/station/station-states';

const { RUNNING, SERVICING, OFFLINE } = STATION_STATE;
const STATES = [RUNNING, SERVICING, OFFLINE];

describe('nextStationState', () => {
  it.each(STATES)('ends the twin when its watch is cancelled while %s', (state) => {
    expect(nextStationState(state, 'cancelled')).toBeNull();
  });

  it.each(STATES)('goes offline from %s when the station drops', (state) => {
    expect(nextStationState(state, 'offline')).toBe(OFFLINE);
  });

  it.each(STATES)('goes to servicing from %s on an alarm, and stops for a person on a fatal one', (state) => {
    expect(nextStationState(state, 'alarm')).toBe(SERVICING);
    expect(nextStationState(state, 'alarm', true)).toBe(STATION_STATE.FAULTED);
  });

  it('runs again when an offline station comes back', () => {
    expect(nextStationState(OFFLINE, 'online')).toBe(RUNNING);
  });

  it('stays in servicing when a station with an alarm comes online', () => {
    expect(nextStationState(SERVICING, 'online')).toBe(SERVICING);
  });

  it('runs again when its alarm clears, or once its minute in servicing is up, since a warning no longer stops it', () => {
    expect(nextStationState(SERVICING, 'cleared')).toBe(RUNNING);
    expect(nextStationState(SERVICING, 'elapsed')).toBe(RUNNING);
    expect(nextStationState(RUNNING, 'elapsed')).toBe(RUNNING);
  });

  it('stays offline when an alarm clears on a station that is down', () => {
    expect(nextStationState(OFFLINE, 'cleared')).toBe(OFFLINE);
  });

  it.each(['timeout', 'bound', 'other'] as const)('stays as it is on a %s wake', (wake) => {
    for (const state of STATES) expect(nextStationState(state, wake)).toBe(state);
  });
});
