import { LINE } from '../modules/manual-line';
import { GANTRY_FAULT, MANUAL_FAULT, PRINTER_FAULT, STATION_FAULT } from './faults';
import { ANY, AREA, AREAS, AUTOMATED_AREAS, CREW, ON_PAUSE, PACE, ROUTE, type Area } from './program';
import type { TrialInput } from './trial-input';

export const FLAVOR = {
  GOLDEN: 'golden',
  REPRINT: 'reprint',
  STATION_RETURN: 'station-return',
  PRINTERS: 'printers',
  GANTRY: 'gantry',
  NEST: 'nest',
  GANTRY_RESTART: 'gantry-restart',
  STATIONS: 'stations',
  PACKAGING: 'packaging',
  CUSTOM: 'custom',
  CHAOS: 'chaos',
  MANUAL_GOLDEN: 'manual-golden',
  MANUAL_REPRINT: 'manual-reprint',
  MANUAL_SEND_BACK: 'manual-send-back',
  MANUAL_ADDONS: 'manual-addons',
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
  line: LINE.AUTOMATED,
  addons: [],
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
  manualRate: 0,
  manualKind: ANY,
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
    name: FLAVOR.NEST,
    label: 'Gantry nest',
    summary: "Six prints finish together. The gantry swaps the first five onto its nest's blanks and leaves the sixth bed bare, so that printer asks for a load. The full nest is released onto the outfeed, the gantry refills and loads the bare printer, and each plate reaches mounting only after it leaves the nest.",
    areas: [],
    defaults: { units: 6 },
  },
  {
    name: FLAVOR.GANTRY_RESTART,
    label: 'Gantry restart',
    summary: 'Six prints finish together, and the gantry restarts after some unloads with plates in its nest, forgetting which they are. The site asks for its state, tells it the plates it recorded, and every exit names its unit again.',
    areas: [AREA.GANTRY],
    defaults: { units: 6, gantryRate: 50, gantryKind: GANTRY_FAULT.RESTART },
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
    summary: 'Every area of the automated line at 25%, any kind of fault. The trial still ends with every unit in the bag.',
    areas: AUTOMATED_AREAS,
    defaults: { printerRate: 25, gantryRate: 25, stationRate: 25, packagingRate: 25 },
  },
  {
    name: FLAVOR.MANUAL_GOLDEN,
    label: 'Manual golden path',
    summary: 'The sales order goes to the manual line. Every frame prints, the harvester walks the set into one bag, and the set rides gluing, trimming and quality inspecting by hand.',
    areas: [],
    defaults: { line: LINE.MANUAL },
  },
  {
    name: FLAVOR.MANUAL_REPRINT,
    label: 'Manual reprint',
    summary: 'The harvester turns down every frame of the first harvest. The bag hangs by printing, the frames print again as a new harvest, and the harvester adds them to the waiting bag.',
    areas: [AREA.MANUAL],
    defaults: { line: LINE.MANUAL, manualRate: 100, manualKind: MANUAL_FAULT.FRAME_FAILED },
  },
  {
    name: FLAVOR.MANUAL_SEND_BACK,
    label: 'Manual send-back',
    summary: 'Quality inspecting sends the set back to trimming on its first visit. The whole bag rides trimming and quality inspecting again.',
    areas: [AREA.MANUAL],
    defaults: { line: LINE.MANUAL, manualRate: 100, manualKind: MANUAL_FAULT.SENT_BACK },
  },
  {
    name: FLAVOR.MANUAL_ADDONS,
    label: 'Manual add-ons',
    summary: 'The first order carries a temple engraving and a textured finish. Trimming checks the finish, and quality inspecting checks both, each on its own checkbox beside the standard checks.',
    areas: [],
    defaults: { line: LINE.MANUAL, addons: ['temple-engraving', 'textured-finish'] },
  },
];

export function flavorOf(name: string): Flavor {
  const flavor = FLAVORS.find((entry) => entry.name === name);
  if (!flavor) throw new Error(`flavor must be one of ${FLAVORS.map((entry) => entry.name).join(', ')}, got "${name}"`);
  return flavor;
}
