import { GANTRY_ALARM } from '../../modules/constants';
import { AREA } from '../program';
import type { Fault } from './fault';

/** What the gantry can do wrong in a trial, as the line spec reports it. */
export const GANTRY_FAULT = { REFUSED: 'move-refused', EMPTY_BED: 'empty-bed', WRONG_TRAY: 'wrong-tray', ALARM: 'gantry-alarm', RESTART: 'gantry-restart' } as const;

/** The alarm the mock gantry raises mid-move. */
export const GANTRY_ALARM_CODE = GANTRY_ALARM.JAM;

export const GANTRY_FAULTS: Fault[] = [
  {
    id: GANTRY_FAULT.REFUSED,
    area: AREA.GANTRY,
    label: 'Refuses the move',
    emits: '`schedule_gantry_ack` REJECTED, `reason_code` INVALID_PAYLOAD',
    impact: 'Nothing moved: the print stays on the bed, sound. The gantry cannot take the job until a person sees why',
    route: 'The harvest is asked again and the gantry goes to gantry servicing, so the same job is not sent again meanwhile',
    recovery: 'The crew signs the gantry back and it harvests the printer',
  },
  {
    id: GANTRY_FAULT.EMPTY_BED,
    area: AREA.GANTRY,
    label: 'Finds no plate',
    emits: `\`alarm_occurred\` WARNING ${GANTRY_ALARM.NO_PART} with the action's \`action_id\`; nothing moves`,
    impact: "The printer's fault: it printed on the plate's underside or not at all, so the print is scrap. The gantry did its part",
    route: 'The print fails: the unit goes to automated reviewing and the printer to print servicing. The gantry goes back to waiting',
    recovery: 'The crew clears the bed and signs the printer back with its plate; the reviewer prints the unit again',
  },
  {
    id: GANTRY_FAULT.WRONG_TRAY,
    area: AREA.GANTRY,
    label: 'Reads another plate',
    emits: '`product_unload` naming, in `carrier_id`, a plate the site did not expect',
    impact: "The plate on the outfeed is the printed one; only its label differs from the site's record",
    route: 'The harvest completes; the unit carries on with the plate the gantry read',
    recovery: 'Nothing to do: the stations find the unit by the plate read at pick',
  },
  {
    id: GANTRY_FAULT.ALARM,
    area: AREA.GANTRY,
    label: 'Jams mid-move',
    emits: `\`alarm_occurred\` CRITICAL ${GANTRY_ALARM_CODE} with the action's \`action_id\` and the plate it held, then \`alarm_cleared\``,
    impact: "The gantry's fault: it stopped holding the printed plate, so the bed is bare and the print's state is unknown until a person sees it",
    route: 'The print is lost: the unit goes to automated reviewing, the gantry to gantry servicing, and the bare printer asks for a blank plate',
    recovery: 'The crew clears the gantry and signs it back, then loads the printer; the reviewer sends a sound plate on or prints the unit again',
  },
  {
    id: GANTRY_FAULT.RESTART,
    area: AREA.GANTRY,
    label: 'Restarts with plates in its nest',
    emits: 'The unload and placement as usual, then a Last Will, a BIRTH, and a `gantry_state` with `state_known` false',
    impact: 'The printed plates are still in the nest, but the gantry no longer knows which they are, so it cannot name them as they leave',
    route: 'The site asks for its state and sends `restore_gantry_state` with the plates it recorded in the nest; the gantry carries on',
    recovery: 'Nothing to do: each `product_exit` names its unit again',
  },
];
