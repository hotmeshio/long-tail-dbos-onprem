import { GANTRY_STATE, type STOP_KIND } from '../modules/constants';

export type GantryState = typeof GANTRY_STATE[keyof typeof GANTRY_STATE];
export type StopKind = typeof STOP_KIND[keyof typeof STOP_KIND];

/** The printer a broker sent the gantry to. */
export interface GantryStopJob {
  needId: string;
  serialNumber: string;
  machineId: string;
  position: number;
  kind: StopKind;
  reload: boolean;
  plateSerial: string | null;
  orderId: string | null;
}

export interface GantryTwinState {
  state: GantryState;
  position: number;
  stop: GantryStopJob | null;
}

export type GantryWake =
  | { kind: 'stop' }
  | { kind: 'again' }
  | { kind: 'trouble' }
  | { kind: 'bound'; stop: GantryStopJob }
  | { kind: 'moved'; ok: boolean }
  | { kind: 'serviced' };

/** The gantry's next state. Null ends the twin. */
export function nextGantryState(twin: GantryTwinState, wake: GantryWake): GantryTwinState | null {
  switch (wake.kind) {
    case 'stop':
      return null;
    case 'again':
      return twin;
    case 'trouble':
      return { ...twin, state: GANTRY_STATE.SERVICING, stop: null };
    case 'bound':
      return twin.state === GANTRY_STATE.WAITING ? { ...twin, state: GANTRY_STATE.WORKING, stop: wake.stop } : twin;
    case 'moved':
      return {
        state: wake.ok ? GANTRY_STATE.WAITING : GANTRY_STATE.SERVICING,
        position: twin.stop?.position ?? twin.position,
        stop: null,
      };
    case 'serviced':
      return { ...twin, state: GANTRY_STATE.WAITING, stop: null };
  }
}
