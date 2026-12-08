import { describe, expect, it } from 'vitest';

import { directionOf, parseSpecTopic, specTopic } from '../../../../../src/fleets/station/spec';

describe('spec topics', () => {
  it('sends commands to a machine, and takes events and telemetry from it', () => {
    expect(directionOf('commands')).toBe('host-eqp');
    expect(directionOf('events')).toBe('eqp-host');
    expect(directionOf('telemetry')).toBe('eqp-host');
  });

  it('lays a topic out as root, site, line, direction, machine and channel, with wildcards for what is left out', () => {
    expect(specTopic('line/v1', { siteId: 'site-1', lineId: 'line-01', address: 'u-1' }, 'commands')).toBe('line/v1/site-1/line-01/host-eqp/u-1/commands');
    expect(specTopic('line/v1', { siteId: 'site-1', lineId: 'line-01' }, 'events')).toBe('line/v1/site-1/line-01/eqp-host/+/events');
  });

  it('reads the levels of a spec topic, and nothing else', () => {
    expect(parseSpecTopic('line/v1', 'line/v1/site-1/line-01/eqp-host/u-1/events')).toEqual({ siteId: 'site-1', lineId: 'line-01', direction: 'eqp-host', address: 'u-1', channel: 'events' });
    expect(parseSpecTopic('line/v1', 'line/v1/site-1/line-01/edge-01/cmd')).toBeNull();
    expect(parseSpecTopic('line/v1', 'other/v1/site-1/line-01/eqp-host/u-1/events')).toBeNull();
  });
});
