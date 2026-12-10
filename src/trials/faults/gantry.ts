import { AREA } from '../program';
import type { Fault } from './fault';

/** What the gantry can do wrong in a trial, as the line spec reports it. */
export const GANTRY_FAULT = { REFUSED: 'move-refused', EMPTY_BED: 'empty-bed', WRONG_TRAY: 'wrong-tray', ALARM: 'gantry-alarm' } as const;

/** The alarm the mock gantry raises mid-move. */
export const GANTRY_ALARM_CODE = 'GANTRY-JAM';

export const GANTRY_FAULTS: Fault[] = [
  {
    id: GANTRY_FAULT.REFUSED,
    area: AREA.GANTRY,
    label: 'Refuses the move',
    emits: '`process_job_create_ack` REJECTED, `reason_code` INVALID_PAYLOAD',
    route: "The printer's harvest fails and the gantry goes to gantry servicing",
    recovery: 'The crew signs the gantry back and the printer asks for its harvest again',
  },
  {
    id: GANTRY_FAULT.EMPTY_BED,
    area: AREA.GANTRY,
    label: 'Finds no plate',
    emits: '`process_end` FAILED, `outcome` FAIL, `fail_reason_code` 2001',
    route: "The printer's harvest fails and the gantry goes to gantry servicing",
    recovery: 'The crew signs the gantry back and the printer asks for its harvest again',
  },
  {
    id: GANTRY_FAULT.WRONG_TRAY,
    area: AREA.GANTRY,
    label: 'Reads another plate',
    emits: '`process_start` and `TRAY_PICKED` with a plate the site did not expect',
    route: 'The harvest completes; the unit carries on with the plate the gantry read',
    recovery: 'Nothing to do: the stations find the unit by the plate read at pick',
  },
  {
    id: GANTRY_FAULT.ALARM,
    area: AREA.GANTRY,
    label: 'Jams mid-move',
    emits: `\`alarm_occurred\` CRITICAL ${GANTRY_ALARM_CODE}, then \`alarm_cleared\``,
    route: "The printer's harvest fails and the gantry goes to gantry servicing",
    recovery: 'The crew signs the gantry back and the printer asks for its harvest again',
  },
];
