import { ADDON_IDS } from '../knowledge';
import type { StationProcess } from '../modules/constants';
import { siteLines } from '../modules/config';
import { faultsOf } from './faults';
import { BASE_SETTINGS, flavorOf } from './flavors';
import {
  ANY, AREA, CREW, FAST_PACE, ON_PAUSE, PACE, ROUTE, STATION_PROCESSES, TRIAL_LIMITS,
  type Area, type Crew, type OnPause, type PaceName, type Route, type TrialProgram,
} from './program';

/** What a person or an agent asks a trial for. Only the flavor is required; it fills in the rest. */
export interface TrialInput {
  flavor: string;
  /** The line the sales order is made on; the flavor's line when empty. */
  line?: string;
  /** The add-ons the trial's first order carries, by slug; its other orders carry none. */
  addons?: string[];
  units?: number;
  seed?: number;
  pace?: PaceName;
  crew?: Crew;
  faultAttempts?: number;
  deadlineMinutes?: number;
  printerRate?: number;
  printerKind?: string;
  printerOnPause?: OnPause;
  gantryRate?: number;
  gantryKind?: string;
  stationRate?: number;
  stationKind?: string;
  stationAt?: string;
  stationRoute?: Route;
  packagingRate?: number;
  packagingKind?: string;
  manualRate?: number;
  manualKind?: string;
}

export type TrialSettings = typeof BASE_SETTINGS & { flavor: string; seed?: number };

/** The ids a trial runs under. */
export interface TrialIds { trialId: string; salesOrderId: string; seed: number; units: string[] }

const SETTING_KEYS = new Set<string>([...Object.keys(BASE_SETTINGS), 'flavor', 'seed']);

/** The settings a caller gave: known keys with a value. A form's notes and empty fields drop out. */
const defined = <T extends object>(value: T): Partial<T> =>
  Object.fromEntries(Object.entries(value).filter(([key, v]) => SETTING_KEYS.has(key) && v !== undefined && v !== null && v !== '')) as Partial<T>;

function oneOf(name: string, value: string, allowed: readonly string[]): void {
  if (!allowed.includes(value)) throw new Error(`${name} must be one of ${allowed.join(', ')}, got "${value}"`);
}

function between(name: string, value: number, min: number, max: number): void {
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${name} must be a whole number from ${min} to ${max}, got "${value}"`);
}

const kindsOf = (area: Area) => [ANY, ...faultsOf(area).map((fault) => fault.id)];

/** The flavor's settings with the caller's on top, checked. */
export function trialSettings(input: TrialInput): TrialSettings {
  const flavor = flavorOf(input.flavor);
  const settings = { ...BASE_SETTINGS, ...defined(flavor.defaults), ...defined(input), flavor: flavor.name } as TrialSettings;
  between('units', settings.units, 1, TRIAL_LIMITS.MAX_UNITS);
  between('faultAttempts', settings.faultAttempts, 1, TRIAL_LIMITS.MAX_FAULT_ATTEMPTS);
  between('deadlineMinutes', settings.deadlineMinutes, 5, 24 * 60);
  for (const area of [AREA.PRINTER, AREA.GANTRY, AREA.STATION, AREA.PACKAGING, AREA.MANUAL] as const) {
    between(`${area}Rate`, settings[`${area}Rate`], 0, 100);
    oneOf(`${area}Kind`, settings[`${area}Kind`], kindsOf(area));
  }
  // A trial runs only on a line this site runs (LINES)
  oneOf('line', settings.line, siteLines());
  for (const addOn of settings.addons) oneOf('addons', addOn, ADDON_IDS);
  oneOf('pace', settings.pace, Object.values(PACE));
  oneOf('crew', settings.crew, Object.values(CREW));
  oneOf('printerOnPause', settings.printerOnPause, Object.values(ON_PAUSE));
  oneOf('stationAt', settings.stationAt, [ANY, ...STATION_PROCESSES]);
  oneOf('stationRoute', settings.stationRoute, Object.values(ROUTE));
  if (settings.seed !== undefined) between('seed', settings.seed, 0, 2 ** 31 - 1);
  return settings;
}

/** The program the machines and the crew read, from checked settings and the trial's ids. */
export function programOf(settings: TrialSettings, ids: TrialIds): TrialProgram {
  return {
    trialId: ids.trialId,
    salesOrderId: ids.salesOrderId,
    line: settings.line,
    flavor: settings.flavor,
    seed: ids.seed,
    units: ids.units,
    faultAttempts: settings.faultAttempts,
    crew: settings.crew,
    ...(settings.pace === PACE.FAST ? { pace: FAST_PACE } : {}),
    printer: { rate: settings.printerRate, kind: settings.printerKind, onPause: settings.printerOnPause },
    gantry: { rate: settings.gantryRate, kind: settings.gantryKind },
    station: { rate: settings.stationRate, kind: settings.stationKind, at: settings.stationAt as StationProcess | typeof ANY, route: settings.stationRoute },
    packaging: { rate: settings.packagingRate, kind: settings.packagingKind },
    manual: { rate: settings.manualRate, kind: settings.manualKind },
  };
}
