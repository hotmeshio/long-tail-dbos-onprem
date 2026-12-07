import { Machines } from '@hotmeshio/long-tail';
import { describe, expect, it } from 'vitest';

import { commandCodec } from '../../../src/fleets/command-codec';
import type { FleetCommands } from '../../../src/types/fleet-commands';
import { rowOpForm } from '../../helpers/row-ops';

const { OP } = Machines;
const FLEET = { siteId: 'site-1', fleetId: 'presses', machines: [] };

const COMMANDS: FleetCommands = {
  controls: [{ op: OP.PAUSE, does: 'Hold the press.' }],
  own: [
    { op: 'press', does: 'Press one sheet.', args: { force: { type: 'number', default: 5 } }, required: ['force'] },
    { op: 'vent', does: 'Open the vent.' },
  ],
};

describe('commandCodec', () => {
  const codec = commandCodec('line/v1', FLEET, COMMANDS);

  it('offers the control ops a family declares, and only those', () => {
    expect(codec.controlOps).toEqual([OP.PAUSE]);
    expect(commandCodec('line/v1', FLEET, { controls: [], own: [] }).controlOps).toEqual([]);
  });

  it('offers each command of its own with a form: its purpose, its args and what it requires', () => {
    expect(codec.rowOps).toEqual([
      { op: 'press', args: { type: 'object', description: 'Press one sheet.', properties: { force: { type: 'number', default: 5 } }, required: ['force'] } },
      { op: 'vent', args: { type: 'object', description: 'Open the vent.', properties: {}, required: [] } },
    ]);
  });

  it('copies what a command requires, so the declaration stays as written', () => {
    rowOpForm(codec, 'press').required.push('extra');
    expect(COMMANDS.own[0].required).toEqual(['force']);
  });

  it('speaks the generic wire under the fleet', () => {
    const generic = Machines.genericCodec({ root: 'line/v1', line: FLEET });
    expect(codec.root).toBe(generic.root);
    expect(codec.channels).toEqual(generic.channels);
    expect(typeof codec.decode).toBe('function');
    expect(typeof codec.encode).toBe('function');
  });
});
