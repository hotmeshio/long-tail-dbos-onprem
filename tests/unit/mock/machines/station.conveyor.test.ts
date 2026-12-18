import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MESSAGE } from '../../../../src/fleets/spec';
import { conveyorTopic } from '../../../../src/floor/conveyor';
import { PROCESS } from '../../../../src/modules/constants';
import { spyOnLog } from '../../../helpers/log-spy';
import { SITE_ID, makeStationHarness, type StationHarness } from '../../../helpers/station-harness';

const { PRODUCT_ENTRY_SCAN, PRODUCT_EXIT } = MESSAGE;
const EDGE = 'trim-01';
const MOUNT = 'cover-01';
const INSPECT = 'inspect-01';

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

describe('MockStation on the conveyor', () => {
  it('scans a plate in only at the station the conveyor brings it to', async () => {
    rig.arrive(PROCESS.COVERING, 'PL-1');
    await rig.settle();
    expect(rig.events(MOUNT, PRODUCT_ENTRY_SCAN)).toEqual([expect.objectContaining({ carrier_id: 'PL-1', scan_data: 'PL-1', scan_status: 'READ' })]);
    expect(rig.events(EDGE, PRODUCT_ENTRY_SCAN)).toEqual([]);
    expect(rig.events(INSPECT, PRODUCT_ENTRY_SCAN)).toEqual([]);
  });

  it('scans a plate once while it waits for its job, however often the conveyor says it is there', async () => {
    rig.arrive(PROCESS.TRIMMING, 'PL-1');
    rig.arrive(PROCESS.TRIMMING, 'PL-1');
    await rig.settle();
    rig.arrive(PROCESS.TRIMMING, 'PL-1');
    await rig.settle();
    expect(rig.events(EDGE, PRODUCT_ENTRY_SCAN)).toHaveLength(1);
  });

  it('scans a plate again after a minute with no job', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      rig.arrive(PROCESS.TRIMMING, 'PL-1');
      await rig.settle();
      vi.setSystemTime(Date.now() + 61_000);
      rig.arrive(PROCESS.TRIMMING, 'PL-1');
      await rig.settle();
      expect(rig.events(EDGE, PRODUCT_ENTRY_SCAN)).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('meets the next station only when the conveyor brings the plate there', async () => {
    rig.arrive(PROCESS.TRIMMING, 'PL-1');
    await rig.settle();
    await rig.answer(EDGE);
    expect(rig.events(EDGE, PRODUCT_EXIT)).toHaveLength(1);
    expect(rig.events(MOUNT, PRODUCT_ENTRY_SCAN)).toEqual([]);
    rig.arrive(PROCESS.COVERING, 'PL-1');
    await rig.settle();
    expect(rig.events(MOUNT, PRODUCT_ENTRY_SCAN)).toEqual([expect.objectContaining({ carrier_id: 'PL-1' })]);
  });

  it('ignores a message that names no plate', async () => {
    rig.broker.publish(conveyorTopic(SITE_ID, PROCESS.TRIMMING), 'not json');
    rig.broker.publish(conveyorTopic(SITE_ID, PROCESS.TRIMMING), JSON.stringify({ needId: 'need-1' }));
    await rig.settle();
    expect(rig.events(EDGE, PRODUCT_ENTRY_SCAN)).toEqual([]);
  });
});
