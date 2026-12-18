import { SCAN_TRIES, STATION_PROFILE, type StationAlarm, type StationProfile } from '../../fleets/station/catalog';
import { PROCESS } from '../../modules/constants';
import { AREA } from '../program';
import type { Fault } from './fault';

/** What a station can do wrong in a trial, as the line spec reports it. */
export const STATION_FAULT = {
  SCAN_MISSED: 'scan-missed',
  RECIPE_UNAVAILABLE: 'recipe-unavailable',
  PAUSED: 'station-paused',
  FAULT: 'station-fault',
  QUALITY_FAIL: 'quality-fail',
  ABORTED: 'aborted',
} as const;

const EDGING = STATION_PROFILE[PROCESS.EDGING];
const MOUNTING = STATION_PROFILE[PROCESS.MOUNTING];
const INSPECTING = STATION_PROFILE[PROCESS.INSPECTING];
/** One alarm at edging and at mounting, as the docs name them: `edging 1002 Safety guard open, mounting ...`. */
const byStation = (alarmOf: (profile: StationProfile) => StationAlarm) => {
  const named = (name: string, { code, text }: StationAlarm) => `${name} ${code} ${text}`;
  return `${named(PROCESS.EDGING, alarmOf(EDGING))}, ${named(PROCESS.MOUNTING, alarmOf(MOUNTING))}`;
};

export const STATION_FAULTS: Fault[] = [
  {
    id: STATION_FAULT.SCAN_MISSED,
    area: AREA.STATION,
    label: 'Cannot read the label',
    emits: `${SCAN_TRIES} \`product_entry_scan\` NO_READ, then \`alarm_occurred\` WARNING ${EDGING.unreadable.code} ${EDGING.unreadable.text} while it holds the plate, then a READ and \`alarm_cleared\``,
    impact: 'The plate is sound; only its label cannot be read, and the station holds it at the entry',
    route: 'The warning is recorded and the station keeps running; the read starts the visit',
    recovery: 'A person cleans or replaces the label and the station reads it',
  },
  {
    id: STATION_FAULT.RECIPE_UNAVAILABLE,
    area: AREA.STATION,
    label: 'Cannot use its files',
    emits: `\`process_job_create_ack\` REJECTED, \`reason_code\` RECIPE_UNAVAILABLE (edging: ${EDGING.refusal}; mounting: ${MOUNTING.refusal}), exit REJECTED_ENTRY`,
    impact: "The station never touched the plate; it cannot work from the job's files. The station itself is sound",
    route: 'The need fails: the unit goes to automated reviewing',
    recovery: 'The reviewer routes the unit per the trial',
  },
  {
    id: STATION_FAULT.PAUSED,
    area: AREA.STATION,
    label: 'Pauses',
    emits: `\`alarm_occurred\` WARNING (${byStation((profile) => profile.paused)}), then \`alarm_cleared\``,
    impact: 'The station waits mid-cycle with the plate inside; nothing is lost',
    route: 'The warning is recorded and the station keeps running; only a critical alarm stops it',
    recovery: 'The station finishes the plate on its own',
  },
  {
    id: STATION_FAULT.FAULT,
    area: AREA.STATION,
    label: 'Faults',
    emits: `\`alarm_occurred\` CRITICAL (${byStation((profile) => profile.fault)}), \`process_end\` FAILED, exit MANUAL_REMOVAL`,
    impact: "The cycle stopped part way (edging's guard opened mid-cut, mounting lost its vacuum), so the plate may be partly worked. The station needs a person",
    route: 'The need is lost: the unit goes to automated reviewing, and the station to station servicing, holding its plates on the conveyor',
    recovery: 'The crew signs the station back; the reviewer routes the unit per the trial',
  },
  {
    id: STATION_FAULT.QUALITY_FAIL,
    area: AREA.STATION,
    label: 'Fails the plate',
    emits: `\`process_end\` COMPLETED, \`outcome\` FAIL, defect ${EDGING.defect} (${EDGING.measure.name}), ${MOUNTING.defect} (${MOUNTING.measure.name}) or ${INSPECTING.defect} out of tolerance, exit MANUAL_REMOVAL`,
    impact: 'The work is out of tolerance; the station is sound. The plate may be reworked or printed again',
    route: 'The need fails: the unit goes to automated reviewing',
    recovery: 'The reviewer routes the unit per the trial',
  },
  {
    id: STATION_FAULT.ABORTED,
    area: AREA.STATION,
    label: 'Aborts the job',
    emits: '`process_end` ABORTED, `outcome` PENDING with no defect code, exit MANUAL_REMOVAL',
    impact: 'The station stopped before working the plate; the plate is sound',
    route: 'The need goes back to its queue',
    recovery: 'The plate rides the conveyor back in and the station runs it again',
  },
];
