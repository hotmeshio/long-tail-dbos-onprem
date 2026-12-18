import type { Machines } from '@hotmeshio/long-tail';

import { answerPlate, closePlateInPlace } from '../activities/escalations/plates';
import { MESSAGE } from '../fleets/spec/protocol';
import { HANDLER } from '../modules/constants';
import type { StationMessage } from '../floor/plate-request';

/** A station's message as the gateway hands it to a handler. */
export const messageOf = ({ siteId, lineId, machineId, ref, event }: Machines.MachineMessageInput): StationMessage =>
  ({ siteId, lineId, machineId, ref, event });

/**
 * A station's scan and closing reports, taken in place: the scan is answered
 * with the job for the need the station claims, and a closing report is kept
 * on the need and settles it. Either parks, to its workflow, when its need or
 * the report before it is not there yet.
 */
export const plateHandlers: Readonly<Record<string, Machines.MachineHandler>> = {
  [HANDLER.PLATE_IN]: async (input) => {
    const answered = await answerPlate(messageOf(input));
    return 'job' in answered
      ? { answer: { args: answered.job, op: MESSAGE.PROCESS_JOB_CREATE } }
      : { park: true, reason: answered.park };
  },
  [HANDLER.PLATE_OUT]: async (input) => (await closePlateInPlace(messageOf(input))
    ? { recorded: true }
    : { park: true, reason: 'the report before it is not kept yet' }),
};
