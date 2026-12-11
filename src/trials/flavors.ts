import { GANTRY_FAULT, PRINTER_FAULT, STATION_FAULT } from './faults';
import { ANY, AREA, AREAS, CREW, ON_PAUSE, PACE, ROUTE, type Area } from './program';
import type { TrialInput } from './trial-input';

export const FLAVOR = {
  GOLDEN: 'golden',
  REPRINT: 'reprint',
  STATION_RETURN: 'station-return',
  PRINTERS: 'printers',
  GANTRY: 'gantry',
  STATIONS: 'stations',
  PACKAGING: 'packaging',
  CUSTOM: 'custom',
  CHAOS: 'chaos',
} as const;
export type FlavorName = typeof FLAVOR[keyof typeof FLAVOR];

/**
 * A starting point for a trial: what it shows, which areas of the form it
 * opens, and the settings it starts from. Anything the caller sets wins.
 */
export interface Flavor {
  name: FlavorName;
  label: string;
  /** One paragraph for the form's help. */
  summary: string;
  areas: readonly Area[];
  defaults: Partial<TrialInput>;
}

/** What every trial starts from before its flavor. */
export const BASE_SETTINGS: Required<Omit<TrialInput, 'flavor' | 'seed'>> = {
  units: 3,
  pace: PACE.FAST,
  crew: CREW.AUTO,
  faultAttempts: 1,
  deadlineMinutes: 60,
  printerRate: 0,
  printerKind: ANY,
  printerOnPause: ON_PAUSE.RESUME,
  gantryRate: 0,
  gantryKind: ANY,
  stationRate: 0,
  stationKind: ANY,
  stationAt: ANY,
  stationRoute: ROUTE.BACK_ONE,
  packagingRate: 0,
  packagingKind: ANY,
};

export const FLAVORS: readonly Flavor[] = [
  {
    name: FLAVOR.GOLDEN,
    label: 'Golden path',
    summary: 'Every machine and every person does the right thing. Each unit prints, rides the three stations, and goes in the bag.',
    areas: [],
    defaults: {},
  },
  {
    name: FLAVOR.REPRINT,
    label: 'Reprint',
    summary: "Every unit's first print fails. The reviewer prints it again, and the second print goes on to the bag.",
    areas: [AREA.PRINTER],
    defaults: { printerRate: 100, printerKind: PRINTER_FAULT.FAILED },
  },
  {
    name: FLAVOR.STATION_RETURN,
    label: 'Back from edging to mounting',
    summary: 'Edging fails every plate on its first visit. The reviewer sends it back to mounting, and it rides mounting, edging and inspecting again.',
    areas: [AREA.STATION],
    defaults: { stationRate: 100, stationKind: STATION_FAULT.QUALITY_FAIL, stationAt: 'edging', stationRoute: ROUTE.BACK_ONE },
  },
  {
    name: FLAVOR.PRINTERS,
    label: 'Printer trouble',
    summary: 'Printers pause, run out of filament, or fail. The crew services them; lost prints are printed again.',
    areas: [AREA.PRINTER],
    defaults: { printerRate: 50 },
  },
  {
    name: FLAVOR.GANTRY,
    label: 'Gantry trouble',
    summary: 'The gantry refuses moves, finds empty beds, reads the wrong plate, or jams. A bare bed sends the printer to servicing and the unit to print again; anything else the gantry caused sends the gantry to servicing until the crew signs it back.',
    areas: [AREA.GANTRY],
    defaults: { gantryRate: 50, gantryKind: GANTRY_FAULT.EMPTY_BED },
  },
  {
    name: FLAVOR.STATIONS,
    label: 'Station trouble',
    summary: 'Stations miss scans, refuse jobs, pause, fault, fail plates, or abort. The reviewer routes each stopped unit.',
    areas: [AREA.STATION],
    defaults: { stationRate: 50 },
  },
  {
    name: FLAVOR.PACKAGING,
    label: 'Packer rejects',
    summary: 'The packer turns units back with a reason and a suggested step. The reviewer follows the suggestion.',
    areas: [AREA.PACKAGING],
    defaults: { packagingRate: 50 },
  },
  {
    name: FLAVOR.CUSTOM,
    label: 'Custom',
    summary: 'Every area opens at 0%. Set the rates you want, for example printers at 50% and the packer at 25%.',
    areas: AREAS,
    defaults: {},
  },
  {
    name: FLAVOR.CHAOS,
    label: 'Chaos',
    summary: 'Every area at 25%, any kind of fault. The trial still ends with every unit in the bag.',
    areas: AREAS,
    defaults: { printerRate: 25, gantryRate: 25, stationRate: 25, packagingRate: 25 },
  },
];

export function flavorOf(name: string): Flavor {
  const flavor = FLAVORS.find((entry) => entry.name === name);
  if (!flavor) throw new Error(`flavor must be one of ${FLAVORS.map((entry) => entry.name).join(', ')}, got "${name}"`);
  return flavor;
}
