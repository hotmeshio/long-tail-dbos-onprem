import { describe, expect, it } from 'vitest';

import { GANTRY_COMMANDS } from '../../../../src/fleets/gantry/commands';
import { MESSAGE } from '../../../../src/fleets/spec/protocol';

describe('GANTRY_COMMANDS', () => {
  it('declares no controls: each action is a handoff the gateway dispatches', () => {
    expect(GANTRY_COMMANDS.controls).toEqual([]);
  });

  it('asks the gantry for its state, and restores the plates in its nest, which it needs named', () => {
    expect(GANTRY_COMMANDS.own.map((command) => command.op)).toEqual([MESSAGE.REQUEST_GANTRY_STATE, MESSAGE.RESTORE_GANTRY_STATE]);
    const restore = GANTRY_COMMANDS.own[1];
    expect(restore.required).toEqual(['nest']);
    for (const command of GANTRY_COMMANDS.own) expect(command.does).toContain('gantry_state');
  });
});
