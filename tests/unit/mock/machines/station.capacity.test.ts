import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MESSAGE } from '../../../../src/fleets/spec';
import { PROCESS } from '../../../../src/modules/constants';
import { spyOnLog } from '../../../helpers/log-spy';
import { makeStationHarness, processJobFor, type StationHarness } from '../../../helpers/station-harness';

const { PRODUCT_ENTRY_SCAN, PROCESS_START, PROCESS_END } = MESSAGE;
const EDGE = 'trim-01';

let rig: StationHarness;

/** Two carriers reach the trimmer and each is sent its own job. */
async function twoCarriers(capacity?: number): Promise<string[]> {
  rig = makeStationHarness({ cycleMs: 30, ...(capacity ? { capacity } : {}) });
  await rig.start();
  rig.arrive(PROCESS.TRIMMING, 'PL-1');
  rig.arrive(PROCESS.TRIMMING, 'PL-2');
  await rig.settle();
  rig.events(EDGE, PRODUCT_ENTRY_SCAN).forEach((scan, at) => rig.sendJob(EDGE, processJobFor(scan.carrier_id, `A-104${at}`)));
  await rig.settle();
  return rig.names(EDGE).filter((name) => name === PROCESS_START || name === PROCESS_END);
}

beforeEach(() => { spyOnLog(); });

afterEach(async () => {
  await rig.settle();
  await rig.stop();
  vi.restoreAllMocks();
});

describe('MockStation capacity', () => {
  it('scans every carrier that arrives, whatever it is working', async () => {
    await twoCarriers();
    expect(rig.events(EDGE, PRODUCT_ENTRY_SCAN).map((scan) => scan.carrier_id)).toEqual(['PL-1', 'PL-2']);
  });

  it('works one carrier at a time by default', async () => {
    expect(await twoCarriers()).toEqual([PROCESS_START, PROCESS_END, PROCESS_START, PROCESS_END]);
  });

  it('works as many carriers at once as it has places, each under its own job', async () => {
    expect(await twoCarriers(2)).toEqual([PROCESS_START, PROCESS_START, PROCESS_END, PROCESS_END]);
    const ends = rig.events(EDGE, PROCESS_END);
    expect(ends.map((end) => [end.carrier_id, end.product_id]).sort()).toEqual([['PL-1', 'A-1040'], ['PL-2', 'A-1041']]);
  });
});
