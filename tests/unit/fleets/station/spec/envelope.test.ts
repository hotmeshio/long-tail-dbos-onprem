import { describe, expect, it } from 'vitest';

import { localTs, siteMessage, stableMessageId, stationMessage } from '../../../../../src/fleets/station/spec';

const SCOPE = { siteId: 'site-1', lineId: 'line-01', machineId: 'c709ebb8-f0d3-4313-a781-b455b29d5db0', timezone: 'America/Chicago' };
const AT = new Date('2026-10-21T14:31:20.000Z');

describe('localTs', () => {
  it('writes the moment in the zone with its offset', () => {
    expect(localTs(AT, 'America/Chicago')).toBe('2026-10-21T09:31:20.000-05:00');
    expect(localTs(new Date('2026-01-10T14:31:20.250Z'), 'America/Chicago')).toBe('2026-01-10T08:31:20.250-06:00');
    expect(localTs(AT, 'UTC')).toBe('2026-10-21T14:31:20.000+00:00');
    expect(localTs(AT, 'Asia/Kolkata')).toBe('2026-10-21T20:01:20.000+05:30');
  });
});

describe('stableMessageId', () => {
  it('gives the same UUID for the same parts, and another for others', () => {
    expect(stableMessageId('cmd-1', 'x')).toBe(stableMessageId('cmd-1', 'x'));
    expect(stableMessageId('cmd-1', 'x')).not.toBe(stableMessageId('cmd-2', 'x'));
    expect(stableMessageId('cmd-1')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('siteMessage', () => {
  it('carries the general envelope, as the site publishes it, with empty payload, metadata and user data', () => {
    const message = siteMessage('event_receipt', SCOPE, { messageId: 'm-1', at: AT }, { message_ids: ['e-1'] });
    expect(message).toEqual({
      message_name: 'event_receipt', schema_version: '1.0', message_id: 'm-1', is_retry: false,
      ts: '2026-10-21T14:31:20.000Z', local_ts: '2026-10-21T09:31:20.000-05:00', local_timezone: 'America/Chicago',
      site_id: 'site-1', line_id: 'line-01', machine_id: SCOPE.machineId, publisher_id: 'automation_manager', responding_to_uuid: null,
      message_ids: ['e-1'], payload: {}, metadata: {}, user_data: {},
    });
  });
});

describe('stationMessage', () => {
  it('adds the station fields and publishes as the station', () => {
    const message = stationMessage('process_start', { ...SCOPE, stationId: 'edge-01', recipeId: 'REC-EDGE-STD' }, { messageId: 'm-2', at: AT, respondingTo: 'm-1' }, { carrier_id: 'PL-1' }, { a: 1 });
    expect(message).toMatchObject({
      publisher_id: 'edge-01', station_id: 'edge-01', operator_id: null, shift_id: null, recipe_id: 'REC-EDGE-STD',
      responding_to_uuid: 'm-1', carrier_id: 'PL-1', payload: { a: 1 },
    });
  });

  it('writes no time for a Last Will', () => {
    const will = stationMessage('connection_status', { ...SCOPE, stationId: 'edge-01' }, { messageId: 'm-3', at: null }, {});
    expect(will).toMatchObject({ ts: null, local_ts: null, recipe_id: null });
  });
});
