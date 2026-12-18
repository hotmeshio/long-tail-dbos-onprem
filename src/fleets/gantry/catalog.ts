import { GANTRY_ALARM, GANTRY_FAIL } from '../../modules/constants';

const REASON_OF: Record<string, string> = { [GANTRY_ALARM.NO_PART]: GANTRY_FAIL.NO_PART_ON_BED };

/** The site's name for an alarm the gantry raised against an action; any other code reads as itself. */
export const alarmReason = (code: string | null | undefined): string => (code ? REASON_OF[code] ?? code : GANTRY_FAIL.MOVE_FAILED);
