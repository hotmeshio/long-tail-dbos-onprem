import { Machines } from '@hotmeshio/long-tail';

import { LIGHT_MODE, PRINT_SPEED, PRINTER_OP } from '../../modules/constants';
import type { FleetCommands } from '../../types/fleet-commands';

const { OP } = Machines;

/**
 * What a P1S may be sent, beside the print job itself. Each names the request
 * of the printer's own MQTT protocol it becomes (see bambu/requests.ts).
 */
export const PRINTER_COMMANDS: FleetCommands = {
  controls: [
    { op: OP.PAUSE, does: 'Hold the running print where it is (print.pause).' },
    { op: OP.RESUME, does: 'Carry on with a paused print (print.resume).' },
    { op: OP.CANCEL, does: 'End the running print for good (print.stop). The unit goes to automated reviewing.', args: { jobId: { type: 'string', title: 'Job', description: 'The print to end.' } }, required: ['jobId'] },
  ],
  own: [
    {
      op: PRINTER_OP.PRINT_SPEED,
      does: 'Set how fast the printer moves (print.print_speed).',
      args: { level: { type: 'string', enum: Object.values(PRINT_SPEED), default: PRINT_SPEED.STANDARD } },
      required: ['level'],
    },
    {
      op: PRINTER_OP.CHAMBER_LIGHT,
      does: 'Turn the chamber light on or off (system.ledctrl).',
      args: { mode: { type: 'string', enum: Object.values(LIGHT_MODE), default: LIGHT_MODE.ON } },
      required: ['mode'],
    },
  ],
};
