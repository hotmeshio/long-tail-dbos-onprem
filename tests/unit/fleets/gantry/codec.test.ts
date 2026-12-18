import { describe, expect, it } from 'vitest';

import { gantryCodec } from '../../../../src/fleets/gantry/codec';
import { rowOpNames } from '../../../helpers/row-ops';
import { floorFleet } from '../../../helpers/station-harness';

const codec = gantryCodec('line/v1', 'America/Chicago')(floorFleet('gantry'));

describe('gantryCodec', () => {
  it("hears the gantry's events and telemetry and writes to its commands", () => {
    expect(codec.channels).toEqual({ events: ['events', 'telemetry'], telemetry: [], commands: ['commands'] });
  });

  it('lays each channel out under the gantry, in the direction it travels', () => {
    const scope = { siteId: 'site-1', lineId: 'gantry', address: 'gantry-01' };
    expect(codec.topicFor?.(scope, 'events')).toBe('line/v1/site-1/gantry/eqp-host/gantry-01/events');
    expect(codec.topicFor?.(scope, 'commands')).toBe('line/v1/site-1/gantry/host-eqp/gantry-01/commands');
  });

  it('is sent handoffs and its state request and restore, receipts what the spec receipts, and names each alarm occurrence once', () => {
    expect(rowOpNames(codec)).toEqual(['request_gantry_state', 'restore_gantry_state']);
    // The gantry answers both with gantry_state, which resolves the command's row with its data
    expect(codec.rowOps?.map((entry) => (typeof entry === 'string' ? entry : entry.reply))).toEqual([true, true]);
    expect(codec.controlOps).toEqual([]);
    expect(typeof codec.receipt).toBe('function');
    expect(codec.alarmIds).toBe('occurrence');
  });
});
