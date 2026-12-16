import { ROLE } from '../modules/constants';
import { MANUAL_STATIONS, MANUAL_STEP, type ManualStation, type ManualStep } from '../modules/manual-line';
import type { Checklist, Choice, Choices, Lookup } from './lookup';

/**
 * The manual line's lists: the order a set meets its stations and where each
 * may send it back, each step's checklist, the reasons a station sends a set
 * back, and why a print fails at harvest.
 */
export const MANUAL_DOMAIN = 'manual-line';

/** A step with a checklist: the harvest and every station. */
export type CheckedStep = typeof ROLE.HARVESTING | ManualStation;

const STEP_LABEL: Record<string, string> = {
  [MANUAL_STEP.PRINTING]: 'Print again',
  [ROLE.GLUING]: 'Gluing',
  [ROLE.TRIMMING]: 'Trimming',
  [ROLE.QUALITY_INSPECTING]: 'Quality inspecting',
};

const choice = (step: ManualStep): Choice => ({ value: step, label: STEP_LABEL[step] ?? step });

/** The order a set meets the stations after harvesting, and the steps a person may send it to. */
export interface ManualRoute {
  stations: ManualStation[];
  /** Where each station may send its set back: printing, or a station before it. */
  sendBack: Record<string, Choice[]>;
  /** Where manual reviewing may send a stopped set: printing, or any station. */
  steps: Choice[];
}

/** The route through these stations, in this order. */
export function manualRouteOf(stations: ManualStation[]): ManualRoute {
  const sendBack = Object.fromEntries(stations.map((station, i) => [station, [MANUAL_STEP.PRINTING, ...stations.slice(0, i)].map(choice)]));
  return { stations, sendBack, steps: [MANUAL_STEP.PRINTING, ...stations].map(choice) };
}

/** The manual line's route, read as `lookup.route`. A set decides its next step by the edition it pinned. */
export const MANUAL_ROUTE: Lookup<ManualRoute> = { domain: MANUAL_DOMAIN, key: 'route', as: 'route', data: manualRouteOf([...MANUAL_STATIONS]) };

const STEP_CHECKS: Record<CheckedStep, Checklist['items']> = {
  [ROLE.HARVESTING]: [
    { id: 'all-off', label: 'Every frame is off its printer' },
    { id: 'label-matches', label: 'The bag label names this sales order' },
    { id: 'beds-clear', label: 'Every printer bed is clear' },
  ],
  [ROLE.GLUING]: [
    { id: 'hinge-bond', label: 'Both hinges bonded and set' },
    { id: 'bridge-bond', label: 'Bridge bonded and set' },
    { id: 'nose-pads', label: 'Nose pads seated' },
    { id: 'glue-clean', label: 'No glue on the frame face' },
  ],
  [ROLE.TRIMMING]: [
    { id: 'edges', label: 'Edges smooth, no flash' },
    { id: 'surface', label: 'Surface clean, no support marks' },
    { id: 'hinge-fit', label: 'Hinges open and close freely' },
    { id: 'temples-level', label: 'Temples sit level' },
  ],
  [ROLE.QUALITY_INSPECTING]: [
    { id: 'matches-order', label: 'Every frame matches its order' },
    { id: 'bonds', label: 'Hinges, bridge and nose pads hold' },
    { id: 'finish', label: 'Edges and surface finished' },
    { id: 'fit', label: 'Temples fold and sit level' },
    { id: 'count', label: 'Every frame of the sales order is in the bag' },
  ],
};

const SEND_BACK_REASONS: Record<ManualStation, Choices['items']> = {
  [ROLE.GLUING]: [
    { value: 'cracked', label: 'Frame cracked' },
    { value: 'warped', label: 'Frame warped, parts will not seat' },
    { value: 'wrong-parts', label: 'Wrong hinges or nose pads' },
    { value: 'other', label: 'Other' },
  ],
  [ROLE.TRIMMING]: [
    { value: 'bond-failed', label: 'A bond let go' },
    { value: 'gouged', label: 'Gouged while trimming' },
    { value: 'hinge-binds', label: 'Hinge binds' },
    { value: 'other', label: 'Other' },
  ],
  [ROLE.QUALITY_INSPECTING]: [
    { value: 'rough-finish', label: 'Edges or surface need another pass' },
    { value: 'bond-failed', label: 'A bond let go' },
    { value: 'wrong-frame', label: 'A frame does not match its order' },
    { value: 'damaged', label: 'A frame is damaged' },
    { value: 'other', label: 'Other' },
  ],
};

/** A step's checklist, read as `lookup.checks`. */
export const checksAt = (step: CheckedStep): Lookup<Checklist> =>
  ({ domain: MANUAL_DOMAIN, key: `checks-${step}`, as: 'checks', data: { items: STEP_CHECKS[step] } });

/** The reasons a station sends its set back, read as `lookup.reasons`. */
export const reasonsAt = (station: ManualStation): Lookup<Choices> =>
  ({ domain: MANUAL_DOMAIN, key: `reasons-${station}`, as: 'reasons', data: { items: SEND_BACK_REASONS[station] } });

/** Why a frame failed on its printer, as the harvester sees it; read as `lookup.printFails`. */
export const PRINT_FAILS: Lookup<Choices> = {
  domain: MANUAL_DOMAIN,
  key: 'print-fails',
  as: 'printFails',
  data: {
    items: [
      { value: 'first-layer', label: 'First layer did not stick' },
      { value: 'layer-shift', label: 'Layer shift' },
      { value: 'warping', label: 'Warping' },
      { value: 'stringing', label: 'Stringing' },
      { value: 'nozzle-clog', label: 'Nozzle clog' },
      { value: 'out-of-filament', label: 'Out of filament' },
      { value: 'design', label: 'Design issue' },
      { value: 'other', label: 'Other' },
    ],
  },
};

/** Every manual line lookup. */
export const MANUAL_LOOKUPS: Lookup[] = [
  MANUAL_ROUTE,
  checksAt(ROLE.HARVESTING),
  ...MANUAL_STATIONS.flatMap((station) => [checksAt(station), reasonsAt(station)]),
  PRINT_FAILS,
];
