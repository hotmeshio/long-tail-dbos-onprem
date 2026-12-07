import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { STATION_MESSAGE } from '../../../../src/modules/constants';
import { spyOnLog } from '../../../helpers/log-spy';
import { jobAnswer, makeStationHarness, type StationHarness } from '../../../helpers/station-harness';

const { ENTRY_SCAN, JOB_CREATE, PROCESS_START, PROCESS_END } = STATION_MESSAGE;
const EDGE = 'edge-01';

let rig: StationHarness;

/** Two plates reach the edger and each is answered under its own scan. */
async function twoPlates(capacity?: number): Promise<string[]> {
  rig = makeStationHarness({ cycleMs: 30, ...(capacity ? { capacity } : {}) });
  await rig.start();
  rig.floor.enter('PL-1');
  rig.floor.enter('PL-2');
  await rig.settle();
  const scans = rig.reports(EDGE, ENTRY_SCAN);
  scans.forEach((scan, at) => rig.send(EDGE, JOB_CREATE, jobAnswer(`A-104${at}`, { carrier_id: scan.carrier_id }), { respondingTo: scan.ref }));
  await rig.settle();
  return rig.reported(EDGE).filter((name) => name === PROCESS_START || name === PROCESS_END);
}

beforeEach(() => { spyOnLog(); });

afterEach(async () => {
  await rig.settle();
  await rig.stop();
  vi.restoreAllMocks();
});

describe('MockStation capacity', () => {
  it('scans every plate that arrives, whatever it is working', async () => {
    await twoPlates();
    expect(rig.reports(EDGE, ENTRY_SCAN).map((scan) => scan.carrier_id)).toEqual(['PL-1', 'PL-2']);
  });

  it('works one plate at a time by default', async () => {
    expect(await twoPlates()).toEqual([PROCESS_START, PROCESS_END, PROCESS_START, PROCESS_END]);
  });

  it('works as many plates at once as it has places, each under its own scan', async () => {
    expect(await twoPlates(2)).toEqual([PROCESS_START, PROCESS_START, PROCESS_END, PROCESS_END]);
    const ends = rig.reports(EDGE, PROCESS_END);
    expect(ends.map((end) => end.carrier_id).sort()).toEqual(['PL-1', 'PL-2']);
    const refs = new Map(rig.reports(EDGE, ENTRY_SCAN).map((scan) => [scan.carrier_id, scan.ref]));
    for (const end of ends) expect(end.ref).toBe(refs.get(end.carrier_id));
  });
});
