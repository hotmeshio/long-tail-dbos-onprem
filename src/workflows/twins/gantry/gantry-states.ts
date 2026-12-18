import { GANTRY_STATE, isGantrySound, type GantryMove, type STOP_KIND } from '../../../modules/constants';

export type GantryState = typeof GANTRY_STATE[keyof typeof GANTRY_STATE];
export type StopKind = typeof STOP_KIND[keyof typeof STOP_KIND];

/** The printer a broker sent the gantry to. */
export interface GantryStopJob {
  needId: string;
  serialNumber: string;
  machineId: string;
  position: number;
  kind: StopKind;
  /** The action the printer's need asks for; a harvest unloads and seats a blank plate. */
  move: GantryMove | null;
  /** The plate the site expects on the bed. */
  carrierId: string | null;
  unitId: string | null;
  /** The line the printer is on, for its `printer_location`. */
  line?: string | null;
  /** The finished print an unload clears. */
  printJobId?: string | null;
}

export interface GantryTwinState {
  state: GantryState;
  position: number;
  stop: GantryStopJob | null;
  /** Why the gantry went to servicing. */
  code: string | null;
  /** What a person said when they sent it there. */
  note?: string | null;
  /** The plate type it handles, as the registry holds it. */
  plateType?: string;
}

export type GantryWake =
  | { kind: 'stop' }
  | { kind: 'again' }
  | { kind: 'offline' }
  | { kind: 'online' }
  | { kind: 'trouble'; code?: string | null; note?: string | null }
  | { kind: 'bound'; stop: GantryStopJob }
  | { kind: 'moved'; ok: boolean; code?: string | null; carryOn?: boolean }
  | { kind: 'serviced'; plateType?: string };

/** The gantry's next state. Null ends the twin. */
export function nextGantryState(twin: GantryTwinState, wake: GantryWake): GantryTwinState | null {
  switch (wake.kind) {
    case 'stop':
      return null;
    case 'again':
      return twin;
    case 'offline':
      return twin.state === GANTRY_STATE.WAITING ? { ...twin, state: GANTRY_STATE.OFFLINE } : twin;
    case 'online':
      return twin.state === GANTRY_STATE.OFFLINE ? { ...twin, state: GANTRY_STATE.WAITING } : twin;
    case 'trouble':
      return { ...twin, state: GANTRY_STATE.SERVICING, stop: null, code: wake.code ?? null, note: wake.note ?? null };
    case 'bound':
      return twin.state === GANTRY_STATE.WAITING ? { ...twin, state: GANTRY_STATE.WORKING, stop: wake.stop } : twin;
    case 'moved': {
      // A bed with no part, a warning on this action, or an action the gantry never took leaves it sound: it waits for the next stop.
      const sound = wake.ok || wake.carryOn === true || isGantrySound(wake.code);
      return {
        ...twin,
        state: sound ? GANTRY_STATE.WAITING : GANTRY_STATE.SERVICING,
        position: twin.stop?.position ?? twin.position,
        stop: null,
        code: sound ? null : wake.code ?? null,
        note: null,
      };
    }
    case 'serviced':
      return { ...twin, state: GANTRY_STATE.WAITING, stop: null, code: null, note: null, ...(wake.plateType ? { plateType: wake.plateType } : {}) };
  }
}
