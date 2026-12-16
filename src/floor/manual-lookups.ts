import { ROLE } from '../modules/constants';
import type { ManualStation } from '../modules/manual-line';

/**
 * The manual line's lists: each station's checklist and the reasons it sends
 * a set back, and why a print fails at harvest. Each is a versioned knowledge
 * entry the site writes from code at startup. A set pins the editions in force
 * when it starts, so its rows read the lists its work was done against.
 */
export const MANUAL_LOOKUP_DOMAIN = 'manual-line';

/** One checklist item: every one must be ticked before the station can close its row. */
export interface CheckItem { id: string; label: string }
/** One choice in a list of reasons. */
export interface ReasonItem { value: string; label: string }

export const STATION_CHECKS: Record<ManualStation, CheckItem[]> = {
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

export const SEND_BACK_REASONS: Record<ManualStation, ReasonItem[]> = {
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

/** Why a frame failed on its printer, as the harvester sees it. */
export const PRINT_FAILS: ReasonItem[] = [
  { value: 'first-layer', label: 'First layer did not stick' },
  { value: 'layer-shift', label: 'Layer shift' },
  { value: 'warping', label: 'Warping' },
  { value: 'stringing', label: 'Stringing' },
  { value: 'nozzle-clog', label: 'Nozzle clog' },
  { value: 'out-of-filament', label: 'Out of filament' },
  { value: 'design', label: 'Design issue' },
  { value: 'other', label: 'Other' },
];

export const checksKey = (station: ManualStation) => `checks-${station}`;
export const reasonsKey = (station: ManualStation) => `reasons-${station}`;
export const PRINT_FAILS_KEY = 'print-fails';

/** Every entry the site writes: its key and its data. */
export const MANUAL_LOOKUPS: Array<{ key: string; data: Record<string, unknown> }> = [
  ...(Object.keys(STATION_CHECKS) as ManualStation[]).flatMap((station) => [
    { key: checksKey(station), data: { items: STATION_CHECKS[station] } },
    { key: reasonsKey(station), data: { items: SEND_BACK_REASONS[station] } },
  ]),
  { key: PRINT_FAILS_KEY, data: { items: PRINT_FAILS } },
];

/** The edition of each entry a set pinned, by key. */
export type PinnedLookups = Record<string, number>;

/** The ref a row carries to one pinned entry. */
export interface LookupRef { domain: string; key: string; version: number; as: string }

const refOf = (pinned: PinnedLookups, key: string, as: string): LookupRef => ({ domain: MANUAL_LOOKUP_DOMAIN, key, version: pinned[key], as });

/** A station's row reads its checklist as `lookup.checks` and its reasons as `lookup.reasons`. */
export const stationRefs = (station: ManualStation, pinned: PinnedLookups): LookupRef[] =>
  [refOf(pinned, checksKey(station), 'checks'), refOf(pinned, reasonsKey(station), 'reasons')];

/** The harvest row reads print failures as `lookup.printFails`. */
export const harvestRefs = (pinned: PinnedLookups): LookupRef[] => [refOf(pinned, PRINT_FAILS_KEY, 'printFails')];
