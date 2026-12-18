import { STATION_STATE } from '../../../modules/constants';
import type { WakeKind } from '../twin-watch';

export type StationState = typeof STATION_STATE[keyof typeof STATION_STATE];

/** A station's next state from what ended its watch. A critical alarm stops it for a person. Null ends the twin. */
export function nextStationState(state: StationState, wake: WakeKind, fatal = false): StationState | null {
  if (wake === 'cancelled') return null;
  if (wake === 'offline') return STATION_STATE.OFFLINE;
  if (wake === 'alarm') return fatal ? STATION_STATE.FAULTED : STATION_STATE.SERVICING;
  if (wake === 'online' && state === STATION_STATE.OFFLINE) return STATION_STATE.RUNNING;
  if ((wake === 'cleared' || wake === 'elapsed') && state === STATION_STATE.SERVICING) return STATION_STATE.RUNNING;
  return state;
}
