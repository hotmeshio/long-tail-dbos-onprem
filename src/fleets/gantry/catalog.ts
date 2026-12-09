import { GANTRY_FAIL } from '../../modules/constants';

/** The gantry's defect codes in `process_end.fail_reason_code`: 0 with PASS, an approved code with FAIL. */
export const GANTRY_DEFECT = { NONE: 0, NO_PART_ON_BED: 2001 } as const;
export const GANTRY_DEFECT_CATALOG = 'gantry-1';

/** The event codes of one action, in `processing_event_occurred.event_code`. */
export const GANTRY_EVENT_CATALOG = 'gantry-1';

/** Where the gantry holds a plate: the spec's `nest_id`. */
export const GANTRY_NEST = 'gripper';

const REASON_OF: Record<number, string> = { [GANTRY_DEFECT.NO_PART_ON_BED]: GANTRY_FAIL.NO_PART_ON_BED };

/** The site's name for a defect code; an unknown code reads as itself. */
export const defectReason = (code: unknown): string => REASON_OF[Number(code)] ?? String(code);
