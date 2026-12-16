import { ROLE } from '../modules/constants';
import { MANUAL_STATIONS, type ManualStation } from '../modules/manual-line';
import type { Checklist, Choices, Lookup } from './lookup';

/** The manual line's lists: each station's checklist and the reasons it sends a set back, and why a print fails. */
export const MANUAL_DOMAIN = 'manual-line';

const STATION_CHECKS: Record<ManualStation, Checklist['items']> = {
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

/** A station's checklist, read as `lookup.checks`. */
export const checksAt = (station: ManualStation): Lookup<Checklist> =>
  ({ domain: MANUAL_DOMAIN, key: `checks-${station}`, as: 'checks', data: { items: STATION_CHECKS[station] } });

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
  ...MANUAL_STATIONS.flatMap((station) => [checksAt(station), reasonsAt(station)]),
  PRINT_FAILS,
];
