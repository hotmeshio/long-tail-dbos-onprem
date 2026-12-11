import { ORDER_STEP, PROCESS, type OrderStep, type StationProcess } from '../modules/constants';

/**
 * Where the line's route is kept: a versioned knowledge entry the site writes
 * from code at startup. Each order pins the edition it started on, and the
 * reviewer and packaging rows carry it as a lookup, `lookup.route`.
 */
export const LINE_ROUTE = { domain: 'line', key: 'route', as: 'route' } as const;

/** One step a person may send a unit to. */
export interface StepOption { value: OrderStep; label: string }

/** The stations a unit meets after printing, in order, and the steps a person may choose. */
export interface LineRoute {
  stations: StationProcess[];
  /** The reviewer's choices: print again, any station, or final inspection. */
  steps: StepOption[];
  /** The packer's suggestions: print again, or any station. */
  returns: StepOption[];
}

/** A route as one order reads it: the edition it pinned. */
export interface PinnedRoute extends LineRoute { version: number }

/** The ref a row carries to the route its order pinned. */
export interface RouteRef { domain: string; key: string; version: number; as: string }

const LABEL: Record<string, string> = {
  [ORDER_STEP.PRINTING]: 'Print it again',
  [ORDER_STEP.MOUNTING]: 'Mounting',
  [ORDER_STEP.EDGING]: 'Edging',
  [ORDER_STEP.INSPECTING]: 'Inspecting',
  [ORDER_STEP.PACKAGING]: 'Final inspection',
};

const option = (value: OrderStep): StepOption => ({ value, label: LABEL[value] ?? value });

/** The route through these stations, in this order. */
export function routeOf(stations: StationProcess[]): LineRoute {
  const returns = [ORDER_STEP.PRINTING as OrderStep, ...stations].map(option);
  return { stations, steps: [...returns, option(ORDER_STEP.PACKAGING)], returns };
}

/** The line this site runs: mounting, then edging, then inspecting. */
export const LINE_STATIONS: StationProcess[] = [PROCESS.MOUNTING, PROCESS.EDGING, PROCESS.INSPECTING];
export const SITE_ROUTE: LineRoute = routeOf(LINE_STATIONS);

/** Whether a station on the route works the step. */
export function isStationOf(route: LineRoute, step: string): boolean {
  return (route.stations as string[]).includes(step);
}

/** The step after a station: the next station, or final inspection after the last. */
export function stepAfter(route: LineRoute, station: string): OrderStep {
  const next = route.stations[(route.stations as string[]).indexOf(station) + 1];
  return next ?? ORDER_STEP.PACKAGING;
}

/** The station a printed unit meets first. */
export const firstStation = (route: LineRoute): OrderStep => route.stations[0];

export const routeRef = (route: PinnedRoute): RouteRef =>
  ({ domain: LINE_ROUTE.domain, key: LINE_ROUTE.key, version: route.version, as: LINE_ROUTE.as });
