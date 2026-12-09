import type { FleetCommands } from '../../types/fleet-commands';

/** The gantry is sent one action at a time, each a handoff the gateway dispatches; it takes no row ops of its own. */
export const GANTRY_COMMANDS: FleetCommands = { controls: [], own: [] };
