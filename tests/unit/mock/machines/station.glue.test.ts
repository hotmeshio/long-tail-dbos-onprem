import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ACK_RESULT, DEPARTURE, MATERIAL_REASON, MESSAGE } from '../../../../src/fleets/spec';
import { glueLinerOf } from '../../../../src/fleets/station/catalog';
import { PROCESS } from '../../../../src/modules/constants';
import { spyOnLog } from '../../../helpers/log-spy';
import { makeStationHarness, type StationHarness } from '../../../helpers/station-harness';

const MOUNT = 'mount-01';
let rig: StationHarness;

beforeEach(() => { spyOnLog(); });
afterEach(async () => {
  await rig.settle();
  await rig.stop();
  vi.restoreAllMocks();
});

describe('a mock station that glues', () => {
  it('scans its liner into its bay when it starts, and works a plate once the site accepts it, listing no glue in its lots', async () => {
    rig = makeStationHarness();
    await rig.start();
    await rig.settle();
    expect(rig.events(MOUNT, MESSAGE.INPUT_MATERIAL_RECEIVED)[0]).toMatchObject({ carrier_id: glueLinerOf(MOUNT), location_id: 'G1' });
    rig.arrive(PROCESS.MOUNTING, 'PL-7');
    await rig.settle();
    await rig.answer(MOUNT);
    expect(rig.events(MOUNT, MESSAGE.PROCESS_JOB_CREATE_ACK)[0]).toMatchObject({ result: ACK_RESULT.ACCEPTED });
    expect(rig.events(MOUNT, MESSAGE.PROCESS_END)[0].consumed_lots.map((lot: { material_id: string }) => lot.material_id)).toEqual(['cover']);
  });

  it('turns a plate away when the site has not accepted its glue', async () => {
    rig = makeStationHarness({ glue: false });
    await rig.start();
    rig.arrive(PROCESS.MOUNTING, 'PL-7');
    await rig.settle();
    await rig.answer(MOUNT);
    expect(rig.events(MOUNT, MESSAGE.PROCESS_JOB_CREATE_ACK)[0]).toMatchObject({ result: ACK_RESULT.REJECTED, reason_code: MATERIAL_REASON.NOT_APPROVED });
    expect(rig.events(MOUNT, MESSAGE.PRODUCT_EXIT)[0]).toMatchObject({ departure_reason: DEPARTURE.REJECTED_ENTRY });
  });
});
