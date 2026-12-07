import { NO_OPEN_NEED, STATION_MESSAGE, STATION_STATUS } from '../../modules/constants';
import type { FleetCommands } from '../../types/fleet-commands';

const plate = { type: 'string', title: 'Plate', description: 'The serial read off the plate.', examples: ['PL-004821'] };

/** What a station may be sent: a call for a plate, and the job that answers its entry scan. */
export const STATION_COMMANDS: FleetCommands = {
  controls: [],
  own: [
    {
      op: STATION_MESSAGE.ENTRY_CALL,
      does: 'Bring a named plate to the station. The station scans it in like any plate that arrives.',
      args: { carrier_id: plate },
      required: ['carrier_id'],
    },
    {
      op: STATION_MESSAGE.JOB_CREATE,
      does: 'The answer to a plate the station scanned in: the job to run on it, or a rejection. The site sends it for each scan. '
        + 'The station acknowledges it, then reports the start, the end and the exit of the plate.',
      args: {
        carrier_id: plate,
        status: { type: 'string', title: 'Answer', enum: [STATION_STATUS.ACCEPTED, STATION_STATUS.REJECTED], default: STATION_STATUS.ACCEPTED },
        orderId: { type: 'string', title: 'Order', description: 'The order the plate carries.', examples: ['A-1042'] },
        process_job_id: { type: 'string', title: 'Job', description: 'The id the station reports the job under.', examples: ['A-1042-edging'] },
        process_type: { type: 'string', title: 'Process', description: 'The work the station does on the plate.', examples: ['edging'] },
        reason: { type: 'string', title: 'Reason', description: 'Why a rejected plate is turned away.', examples: [NO_OPEN_NEED] },
      },
    },
  ],
};
