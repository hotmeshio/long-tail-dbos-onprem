import { AREA } from '../program';
import type { Fault } from './fault';

/** What the people of the manual line get wrong, as a trial programs it. */
export const MANUAL_FAULT = { FRAME_FAILED: 'frame-failed', SENT_BACK: 'sent-back' } as const;

/** The step quality inspecting sends a set back to, and why. */
export const SEND_BACK = { TO: 'trimming', REASON: 'rough-finish' } as const;
/** Why the harvester fails a frame. */
export const FRAME_FAIL_REASON = 'first-layer';

export const MANUAL_FAULTS: Fault[] = [
  {
    id: MANUAL_FAULT.FRAME_FAILED,
    area: AREA.MANUAL,
    label: 'Frame failed at harvest',
    emits: 'The harvesting crew marks the frame failed: first layer did not stick',
    impact: 'The frame is scrap; the good frames go in the bag, and the bag hangs by printing',
    route: 'The frame prints again on the next free printer on the manual line, and the harvester adds it to the waiting bag',
    recovery: 'The whole set goes on to gluing once every frame is good',
  },
  {
    id: MANUAL_FAULT.SENT_BACK,
    area: AREA.MANUAL,
    label: 'Set sent back from quality inspecting',
    emits: 'The quality inspecting crew reports a problem: edges or surface need another pass',
    impact: 'The whole set goes back as one bag',
    route: 'The set goes back to trimming',
    recovery: 'The set rides trimming and quality inspecting again',
  },
];
