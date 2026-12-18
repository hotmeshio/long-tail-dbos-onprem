import type { FleetCommands } from '../../types/fleet-commands';
import { MESSAGE } from '../spec/protocol';

/**
 * The gantry is sent one action at a time, each a handoff the gateway
 * dispatches. Beyond its actions it is asked for its state, and told what its
 * nest holds when it comes back without knowing.
 */
export const GANTRY_COMMANDS: FleetCommands = {
  controls: [],
  own: [
    {
      op: MESSAGE.REQUEST_GANTRY_STATE,
      does: 'Asks the gantry what it holds: each slot of its nest, the plate in its gripper, the action it is on and the actions it has queued. '
        + 'It answers with gantry_state.',
      reply: true,
    },
    {
      op: MESSAGE.RESTORE_GANTRY_STATE,
      does: 'Tells a gantry that came back without knowing its nest which printed plates are in it, so each later product_exit names its unit. '
        + 'It answers with gantry_state.',
      args: {
        nest: {
          type: 'array',
          title: 'Plates in the nest',
          description: 'carrier_id, action_id, process_job_id and product_id per printed plate.',
          items: { type: 'object' },
        },
      },
      required: ['nest'],
      reply: true,
    },
  ],
};
