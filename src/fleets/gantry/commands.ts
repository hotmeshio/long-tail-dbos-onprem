import { GANTRY_OP } from '../../modules/constants';
import type { FleetCommands } from '../../types/fleet-commands';

const printer = { type: 'string', title: 'Printer', description: 'The serial number of the printer to stop over.', examples: ['PRN-001'] };
const position = { type: 'integer', title: 'Position', description: "The printer's place in the row.", examples: [1] };

const plateSerial = { type: 'string', title: 'Plate', description: 'The serial of the plate on the bed.', examples: ['PL-004821'] };

/**
 * What the gantry may be sent: the plate moves and a check that it is there.
 * It reports each milestone of a move as it happens, and queues a move asked
 * for while another runs.
 */
export const GANTRY_COMMANDS: FleetCommands = {
  controls: [],
  own: [
    {
      op: GANTRY_OP.LOAD_PLATE,
      does: 'Set a blank plate on a printer. The gantry reports the plate placed, and its final reply names the plate.',
      args: { printer, position },
      required: ['printer'],
    },
    {
      op: GANTRY_OP.UNLOAD_PLATE,
      does: 'Lift a plate off a printer onto the conveyor. The gantry reports the plate picked, then the plate on the conveyor.',
      args: { printer, position, plateSerial },
      required: ['printer', 'plateSerial'],
    },
    {
      op: GANTRY_OP.SWAP_PLATE,
      does: 'Lift a plate off a printer and set a blank one in the same visit. The gantry reports the plate picked, the plate on the conveyor and the blank plate placed, and its final reply names the new plate.',
      args: {
        printer,
        position,
        plateSerial,
        reload: { type: 'boolean', title: 'Reload', description: 'Set a blank plate on the bed after the pickup.', default: true, examples: [true] },
      },
      required: ['printer', 'plateSerial'],
    },
    {
      op: GANTRY_OP.COMM_CHECK,
      does: 'Ask the gantry whether it is there. It replies at once with whether it is free and the printer it last stopped over.',
    },
  ],
};
