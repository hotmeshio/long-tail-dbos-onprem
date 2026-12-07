import { Machines } from '@hotmeshio/long-tail';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { STATION_MESSAGE } from '../../../../src/modules/constants';
import { spyOnLog } from '../../../helpers/log-spy';
import { makeStationHarness, type StationHarness } from '../../../helpers/station-harness';

const { CHANNEL, MODE, OP, REPLY_STATUS } = Machines;
const EDGE = 'edge-01';

let rig: StationHarness;

beforeEach(async () => {
  spyOnLog();
  rig = makeStationHarness();
  await rig.start();
});

afterEach(async () => {
  await rig.settle();
  await rig.stop();
  vi.restoreAllMocks();
});

describe('MockMachine', () => {
  it('takes its identity from its fleet', () => {
    expect(rig.station(EDGE).ident).toMatchObject({ siteId: 'site-1', machineId: EDGE });
    expect(rig.station(EDGE).machineId).toBe(EDGE);
  });

  it('announces itself with retained presence and an idle snapshot that lists no alarms', () => {
    expect(rig.retained(EDGE, CHANNEL.PRESENCE)).toMatchObject({ online: true });
    expect(rig.retained(EDGE, CHANNEL.SNAPSHOT)).toMatchObject({ mode: MODE.IDLE, jobs: [], alarms: [], cycles: 0 });
  });

  it('answers a repeated command id with its first answer and does the work once', async () => {
    const cmdId = rig.send(EDGE, STATION_MESSAGE.ENTRY_CALL, { carrier_id: 'PL-1' });
    await rig.settle();
    rig.send(EDGE, STATION_MESSAGE.ENTRY_CALL, { carrier_id: 'PL-1' }, {}, cmdId);
    await rig.settle();
    expect(rig.replies(EDGE).map((body) => body.reason)).toEqual(['plate PL-1 called', 'plate PL-1 called (repeat)']);
    expect(rig.reports(EDGE, STATION_MESSAGE.ENTRY_SCAN)).toHaveLength(1);
  });

  it('refuses an op it does not know', async () => {
    const cmdId = rig.send(EDGE, 'polish');
    await rig.settle();
    expect(rig.replies(EDGE)).toEqual([{ cmdId, status: REPLY_STATUS.REFUSED, reason: 'unknown op polish' }]);
  });

  it('refuses a command past its expiry', async () => {
    rig.send(EDGE, STATION_MESSAGE.ENTRY_CALL, { carrier_id: 'PL-1', expiresAt: '2020-01-01T00:00:00.000Z' });
    await rig.settle();
    expect(rig.replies(EDGE)[0]).toMatchObject({ status: REPLY_STATUS.REFUSED, reason: 'expired at 2020-01-01T00:00:00.000Z' });
  });

  it('publishes a snapshot when asked', async () => {
    rig.send(EDGE, OP.SNAPSHOT);
    await rig.settle();
    expect(rig.replies(EDGE)[0]).toMatchObject({ status: REPLY_STATUS.ACCEPTED, reason: 'snapshot published' });
  });

  it('refuses a cancel for a job it does not hold', async () => {
    rig.send(EDGE, OP.CANCEL, { jobId: 'A-9999' });
    await rig.settle();
    expect(rig.replies(EDGE)[0]).toMatchObject({ status: REPLY_STATUS.REFUSED, reason: 'no open job A-9999' });
  });

  it('says it is offline when it stops, and keeps silent while its link is down', async () => {
    await rig.station(EDGE).stop();
    expect(rig.retained(EDGE, CHANNEL.PRESENCE)).toMatchObject({ online: false, reason: 'graceful' });
    const before = rig.heard.length;
    rig.send(EDGE, OP.SNAPSHOT);
    await rig.settle();
    expect(rig.heard).toHaveLength(before);
  });
});
