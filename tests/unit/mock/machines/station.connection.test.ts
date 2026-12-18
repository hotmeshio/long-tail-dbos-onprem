import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { COMMUNICATION, MESSAGE, PLC_CONNECTION, STATUS_REASON } from '../../../../src/fleets/spec';
import { keysOf, specKeysOf } from '../../../fixtures/spec-keys';
import { spyOnLog } from '../../../helpers/log-spy';
import { makeStationHarness, STATION_TOPIC_ROOT, type StationHarness } from '../../../helpers/station-harness';

const EDGE = 'trim-01';
const EDGE_UUID = 'c709ebb8-f0d3-4313-a781-b455b29d5db0';

let rig: StationHarness;

beforeEach(async () => {
  spyOnLog();
  rig = makeStationHarness();
  await rig.start();
});

afterEach(() => vi.restoreAllMocks());

describe('MockStation connection', () => {
  it('says it is here with a retained BIRTH on its telemetry, under its UUID', async () => {
    const [birth] = rig.telemetry(EDGE);
    const [kept] = rig.broker.retained(`${STATION_TOPIC_ROOT}/site-1/line-01/eqp-host/${EDGE_UUID}/telemetry`);
    expect(JSON.parse(kept.payload)).toEqual(birth.body);
    expect(birth.body).toMatchObject({
      message_name: MESSAGE.CONNECTION_STATUS, machine_id: EDGE_UUID, station_id: EDGE, line_id: 'line-01', schema_version: '1.2',
      communication_state: COMMUNICATION.ONLINE, status_reason: STATUS_REASON.BIRTH, plc_connection_state: PLC_CONNECTION.CONNECTED,
    });
    expect(keysOf(birth.body)).toEqual(specKeysOf(MESSAGE.CONNECTION_STATUS));
    expect(birth.body.local_ts).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}[+-]\d\d:\d\d$/);
    await rig.stop();
  });

  it('says it is leaving with a retained GRACEFUL_SHUTDOWN on the same connection', async () => {
    await rig.stop();
    const [birth, bye] = rig.telemetry(EDGE).map((msg) => msg.body);
    expect(bye).toMatchObject({ communication_state: COMMUNICATION.OFFLINE, status_reason: STATUS_REASON.GRACEFUL_SHUTDOWN, connection_id: birth.connection_id });
  });

  it('leaves a Last Will that reads OFFLINE, with no time and the time it was prepared', async () => {
    rig.broker.disconnect(`site-1-line-01-${EDGE_UUID}`, false);
    await rig.settle();
    const will = rig.telemetry(EDGE).map((msg) => msg.body).find((body) => body.status_reason === STATUS_REASON.LWT);
    expect(will).toMatchObject({ communication_state: COMMUNICATION.OFFLINE, plc_connection_state: PLC_CONNECTION.UNKNOWN, ts: null, local_ts: null });
    expect(will?.prepared_at).toEqual(expect.any(String));
    await rig.stop();
  });
});
