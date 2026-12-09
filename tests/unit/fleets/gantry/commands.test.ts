import { describe, expect, it } from 'vitest';

import { GANTRY_COMMANDS } from '../../../../src/fleets/gantry/commands';

describe('GANTRY_COMMANDS', () => {
  it('declares no row ops and no controls: each action is a handoff the gateway dispatches', () => {
    expect(GANTRY_COMMANDS).toEqual({ controls: [], own: [] });
  });
});
