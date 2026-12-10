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

export const STATION_FAULTS: Fault[] = [
  {
    id: STATION_FAULT.SCAN_MISSED,
    area: AREA.STATION,
    label: 'Misses the scan',
    emits: '`product_entry_scan` NO_READ, then a READ on the next try',
    route: 'The site ignores the miss; the read starts the visit',
    recovery: "The station's reader reads the plate again",
  },
  {
    id: STATION_FAULT.RECIPE_UNAVAILABLE,
    area: AREA.STATION,
    label: 'Cannot read its files',
    emits: '`process_job_create_ack` REJECTED, `reason_code` RECIPE_UNAVAILABLE, exit REJECTED_ENTRY',
    route: 'The need fails: the unit goes to the reviewer',
    recovery: 'The reviewer routes the unit per the trial',
  },
  {
    id: STATION_FAULT.PAUSED,
    area: AREA.STATION,
    label: 'Pauses',
    emits: '`alarm_occurred` WARNING STATION-PAUSED, then `alarm_cleared`',
    route: 'The station goes to servicing until its alarm clears',
    recovery: 'The station finishes the plate on its own',
  },
  {
    id: STATION_FAULT.FAULT,
    area: AREA.STATION,
    label: 'Faults',
    emits: '`alarm_occurred` CRITICAL STATION-FAULT, exit MANUAL_REMOVAL',
    route: 'The need is lost: the unit goes to the reviewer, and the station to station servicing, holding its plates on the conveyor',
    recovery: 'The crew signs the station back; the reviewer routes the unit per the trial',
  },
  {
    id: STATION_FAULT.QUALITY_FAIL,
    area: AREA.STATION,
    label: 'Fails the plate',
    emits: '`process_end` COMPLETED, `outcome` FAIL, defect 101, 201 or 301, exit MANUAL_REMOVAL',
    route: 'The need fails: the unit goes to the reviewer',
    recovery: 'The reviewer routes the unit per the trial',
  },
  {
    id: STATION_FAULT.ABORTED,
    area: AREA.STATION,
    label: 'Aborts the job',
    emits: '`process_end` ABORTED, `outcome` PENDING, exit MANUAL_REMOVAL',
    route: 'The need goes back to its queue',
    recovery: 'The plate rides the conveyor back in and the station runs it again',
  },
];
