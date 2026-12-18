import { describe, expect, it } from 'vitest';

import { stationCodec } from '../../../../src/fleets/station/codec';
import { STATION_COMMANDS } from '../../../../src/fleets/station/commands';
import { rowOpNames } from '../../../helpers/row-ops';
import { floorFleet } from '../../../helpers/station-harness';
import { EDGE_UUID } from '../../../helpers/spec-messages';

const codec = stationCodec('line/v1', 'America/Chicago')(floorFleet('trimmer'));

describe('stationCodec', () => {
  it('hears the stations\' events and telemetry and writes to their commands', () => {
    expect(codec.channels).toEqual({ events: ['events', 'telemetry'], telemetry: [], commands: ['commands'] });
  });

  it('lays each channel out under the station\'s UUID and its production line, in the direction it travels', () => {
    const scope = { siteId: 'site-1', lineId: 'trimmer', address: EDGE_UUID };
    expect(codec.topicFor?.(scope, 'events')).toBe(`line/v1/site-1/line-01/eqp-host/${EDGE_UUID}/events`);
    expect(codec.topicFor?.(scope, 'commands')).toBe(`line/v1/site-1/line-01/host-eqp/${EDGE_UUID}/commands`);
  });

  it('offers the job as its one command, and names each alarm occurrence once', () => {
    expect(rowOpNames(codec)).toEqual(STATION_COMMANDS.own.map(({ op }) => op));
    expect(codec.alarmIds).toBe('occurrence');
    expect(typeof codec.receipt).toBe('function');
  });
});
