import { PROCESS, type StationProcess } from '../../modules/constants';
import { SEVERITY } from '../spec/protocol';

/** One alarm a station raises: its code in the alarm catalog, its severity and its text. */
export interface StationAlarm {
  code: string;
  severity: typeof SEVERITY[keyof typeof SEVERITY];
  text: string;
}

/** The value a station measures as it works, reported in `process_end.payload`. */
export interface Measure {
  name: string;
  unit: string;
  setpoint: number;
  tolerance: number;
  drift: number;
}

/** One material a station uses on each product, as `process_end.consumed_lots` lists it. */
export interface Consumed {
  material_id: string;
  lot_number: string;
  quantity: number;
  unit_of_measure: string;
}

/** What one station reports in its own terms: its alarms, defect, measurement, materials and refusal. */
export interface StationProfile {
  alarmCatalog: string;
  /** Raised mid-cycle; the station finishes the product once it clears. */
  paused: StationAlarm;
  /** Stops the product after it started. */
  fault: StationAlarm;
  /** Raised after the reader fails its tries at the entry; the plate is held until a person fixes its label. */
  unreadable: StationAlarm;
  defect: number;
  measure: Measure;
  consumed: Consumed[];
  /** Why the station refuses a job whose files it cannot use. */
  refusal: string;
  /** A station that glues: the bay its liner sits in and the batch it holds. The site links each insole to the batch, so `consumed_lots` leaves glue out. */
  glue?: { bay: string; lot: string };
}

/** The barcode on the liner of glue a station on the mock floor loads. */
export const glueLinerOf = (machineId: string): string => `LINER-${machineId}`;

export const DEFECT_CATALOG_VERSION = '1';
/** How many times the reader tries a plate before it holds it and raises an alarm. */
export const SCAN_TRIES = 3;

/** The shared line alarm list, with the station vendor's own codes in its 10000 range. */
const LINE_ALARMS = '0.1';
const UNREADABLE: StationAlarm = { code: '10111', severity: SEVERITY.WARNING, text: 'QR code not found' };

/**
 * Each station's profile. Edging works as a laser trim: it cuts the outline
 * and grinds the edge. Mounting works as a covering: it heats a cover, glues
 * it on and rolls it down. Codes 1xxx to 8xxx come from the shared list;
 * 10000-range numbers follow the order the vendor presented its alarms.
 */
export const STATION_PROFILE: Record<StationProcess, StationProfile> = {
  [PROCESS.EDGING]: {
    alarmCatalog: LINE_ALARMS,
    paused: { code: '10102', severity: SEVERITY.WARNING, text: 'Vision result out of range' },
    fault: { code: '1002', severity: SEVERITY.CRITICAL, text: 'Safety guard open' },
    unreadable: UNREADABLE,
    defect: 101,
    measure: { name: 'trim_offset_mm', unit: 'mm', setpoint: 0, tolerance: 0.5, drift: 0.2 },
    consumed: [],
    refusal: 'cut path could not be generated from the outline file',
  },
  [PROCESS.MOUNTING]: {
    alarmCatalog: LINE_ALARMS,
    paused: { code: '10201', severity: SEVERITY.WARNING, text: 'Cover material low' },
    fault: { code: '3004', severity: SEVERITY.CRITICAL, text: 'Vacuum not achieved' },
    unreadable: UNREADABLE,
    defect: 201,
    measure: { name: 'cover_temp_c', unit: 'degC', setpoint: 240, tolerance: 10, drift: 3 },
    consumed: [{ material_id: 'cover', lot_number: 'CV-2612-01', quantity: 1, unit_of_measure: 'each' }],
    refusal: 'roller path could not be generated from the outline file',
    glue: { bay: 'G1', lot: 'AD-2612-01' },
  },
  [PROCESS.INSPECTING]: {
    alarmCatalog: '1',
    paused: { code: 'STATION-PAUSED', severity: SEVERITY.WARNING, text: 'Station paused' },
    fault: { code: 'STATION-FAULT', severity: SEVERITY.CRITICAL, text: 'Station fault' },
    unreadable: UNREADABLE,
    defect: 301,
    measure: { name: 'power_error_d', unit: 'D', setpoint: 0, tolerance: 0.12, drift: 0.06 },
    consumed: [],
    refusal: 'the recipe is not on the station',
  },
};

/** The profile of a station's process; inspecting's when the process is not a station's. */
export const profileOf = (process: string): StationProfile =>
  STATION_PROFILE[process as StationProcess] ?? STATION_PROFILE[PROCESS.INSPECTING];
