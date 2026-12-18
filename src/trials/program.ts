import { LINE_STATIONS } from '../floor/line-route';
import { ORDER_STEP, PROCESS, type OrderStep, type StationProcess } from '../modules/constants';

/** Where a fault strikes: a printer, the gantry, a station, the packer at final inspection, or the people of the manual line. */
export const AREA = { PRINTER: 'printer', GANTRY: 'gantry', STATION: 'station', PACKAGING: 'packaging', MANUAL: 'manual' } as const;
export type Area = typeof AREA[keyof typeof AREA];
export const AREAS: readonly Area[] = Object.values(AREA);
/** The areas of the automated line. */
export const AUTOMATED_AREAS: readonly Area[] = [AREA.PRINTER, AREA.GANTRY, AREA.STATION, AREA.PACKAGING];

/** Any kind of fault the area can produce, chosen per strike. */
export const ANY = 'any';

/** Who answers the people's rows for a trial's units: the crew brokers, or people at the dashboard. */
export const CREW = { AUTO: 'auto', PEOPLE: 'people' } as const;
export type Crew = typeof CREW[keyof typeof CREW];

/** How fast a trial's machines run: trial timings, or the mock floor's own. */
export const PACE = { FAST: 'fast', FLOOR: 'floor' } as const;
export type PaceName = typeof PACE[keyof typeof PACE];

/** Where the reviewer sends a unit a station stopped: the same station, the station before it, or a new print. */
export const ROUTE = { REDO: 'redo', BACK_ONE: 'back-one', REPRINT: 'reprint' } as const;
export type Route = typeof ROUTE[keyof typeof ROUTE];

/** What the crew decides for a print a printer paused with an error. */
export const ON_PAUSE = { RESUME: 'resume', LOST: 'lost' } as const;
export type OnPause = typeof ON_PAUSE[keyof typeof ON_PAUSE];

/** Why the packer turns a unit back, and the step they suggest for it. */
export const PACK_REASON = { COSMETIC: 'cosmetic', FIT: 'fit', PRESCRIPTION: 'prescription', DAMAGED: 'damaged' } as const;
export type PackReason = typeof PACK_REASON[keyof typeof PACK_REASON];
export const PACK_RETURN: Record<PackReason, OrderStep> = {
  [PACK_REASON.COSMETIC]: ORDER_STEP.TRIMMING,
  [PACK_REASON.FIT]: ORDER_STEP.COVERING,
  [PACK_REASON.PRESCRIPTION]: ORDER_STEP.PRINTING,
  [PACK_REASON.DAMAGED]: ORDER_STEP.PRINTING,
};

/** The stations a trial can strike, in the order the site's route meets them. */
export const STATION_PROCESSES: readonly StationProcess[] = LINE_STATIONS;

/** How often an area's faults strike (percent of tries) and which kind strikes, or `any`. */
export interface Trouble { rate: number; kind: string }

/** Seconds a trial's machines, conveyor and crew take; `nestIdleSeconds` is how long the gantry holds a part-full nest before it releases it. */
export interface Pace { printSeconds: number; gantrySeconds: number; stationSeconds: number; conveyorSeconds: number; crewSeconds: number; nestIdleSeconds?: number }

/**
 * One trial's settings, as the mock machines and the crew brokers read them.
 * A fault strikes only on a unit's first `faultAttempts` tries at an area, and
 * only on a plate's first visit to a station, so every unit reaches the bag.
 */
export interface TrialProgram {
  trialId: string;
  salesOrderId: string;
  /** The line the trial's sales order is made on. */
  line?: string;
  flavor: string;
  seed: number;
  units: string[];
  faultAttempts: number;
  crew: Crew;
  pace?: Pace;
  printer: Trouble & { onPause: OnPause };
  gantry: Trouble;
  station: Trouble & { at: StationProcess | typeof ANY; route: Route };
  packaging: Trouble;
  /** The manual line: the harvester fails frames, and quality inspecting sends sets back. */
  manual?: Trouble;
}

export const TRIAL_LIMITS = { MAX_UNITS: 8, MAX_FAULT_ATTEMPTS: 3 } as const;

/** Trial timings: a print in 10 s, a 3 s ride to each station, the crew answers in 3 s, and a part-full nest is released after 5 s. */
export const FAST_PACE: Pace = { printSeconds: 10, gantrySeconds: 2, stationSeconds: 3, conveyorSeconds: 3, crewSeconds: 3, nestIdleSeconds: 5 };
/** How long the crew waits on the mock floor's own pace. */
export const FLOOR_CREW_SECONDS = 30;

/** The seconds the crew waits before answering a trial's row. */
export const crewSecondsOf = (program: TrialProgram) => program.pace?.crewSeconds ?? FLOOR_CREW_SECONDS;
