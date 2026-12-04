import { Machines } from '@hotmeshio/long-tail';
import { conditional } from '@hotmeshio/long-tail-dbos';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import * as cell from '../../../src/activities/cell';
import { ROLE } from '../../../src/modules/constants';
import { finishFrame, finishKey } from '../../../src/workflows/finishing';
import { ORDER_ID } from '../../helpers/order-fixtures';
import { GLUER, TRIMMER, finishingPlan } from '../../helpers/order-plan-fixture';
import { scriptWaits, waitConfig, waitKeys } from '../../helpers/wait-script';

vi.mock('@hotmeshio/long-tail-dbos', () => ({ conditional: vi.fn() }));
vi.mock('../../../src/lib/durable', () => ({ proxySteps: vi.fn((activities: unknown) => activities) }));
vi.mock('../../../src/activities/cell', () => ({ leastBusy: vi.fn() }));

const { DECISION, HANDOFF_ERROR, signalKeys } = Machines;
const waits = conditional as unknown as Mock;
const leastBusy = cell.leastBusy as unknown as Mock;
const ROUTE = finishKey(ORDER_ID);
const GLUE = signalKeys.handoff(ROUTE, 0, 1);
const REGLUE = signalKeys.handoff(ROUTE, 0, 2);
const TRIM = signalKeys.handoff(ROUTE, 1, 1);
const GLUE_STOPPED = signalKeys.handoffError(ROUTE, 0, 1, 1);
const GLUE_2 = { ...GLUER, machineId: 'glue-02' };

beforeEach(() => {
  waits.mockReset();
  leastBusy.mockReset().mockImplementation(async (_line: unknown, process: string) => (process === 'glue' ? GLUE_2 : TRIMMER));
});

describe('finishFrame', () => {
  it('glues on the least busy gluer, by its plate, then trims', async () => {
    scriptWaits(waits, { [GLUE]: { received: true }, [TRIM]: { received: true } });
    expect(await finishFrame(ORDER_ID, 'PL-7', finishingPlan())).toEqual({ done: true, plateId: 'PL-7' });
    expect(waitKeys(waits)).toEqual([GLUE, TRIM]);
    expect(waitConfig(waits, GLUE)).toMatchObject({ role: ROLE.GLUER });
    expect(waitConfig(waits, GLUE).metadata).toMatchObject({ fleetId: 'finish-1', toMachine: 'glue-02', fromMachine: null, plateId: 'PL-7', units: [{ unitId: ORDER_ID, carrierId: 'PL-7' }] });
    expect(waitConfig(waits, TRIM).metadata).toMatchObject({ fromMachine: 'glue-02', toMachine: 'trim-01' });
  });

  it('falls back to the first declared station when none reports', async () => {
    leastBusy.mockResolvedValue(null);
    scriptWaits(waits, { [GLUE]: { received: true }, [TRIM]: { received: true } });
    await finishFrame(ORDER_ID, null, finishingPlan());
    expect(waitConfig(waits, GLUE).metadata).toMatchObject({ toMachine: 'glue-01', units: [{ unitId: ORDER_ID, carrierId: null }] });
  });

  it('runs a stopped hop again on retry, and ends the order on scrap', async () => {
    const jam = { errorCode: HANDOFF_ERROR.JAM, detail: 'hinge misfed' };
    scriptWaits(waits, { [GLUE]: jam, [GLUE_STOPPED]: { decision: DECISION.RETRY }, [REGLUE]: { received: true }, [TRIM]: { received: true } });
    expect(await finishFrame(ORDER_ID, 'PL-7', finishingPlan())).toEqual({ done: true, plateId: 'PL-7' });
    waits.mockReset();
    scriptWaits(waits, { [GLUE]: jam, [GLUE_STOPPED]: { decision: DECISION.SCRAP } });
    expect(await finishFrame(ORDER_ID, 'PL-7', finishingPlan())).toEqual({ done: false, notes: 'hinge misfed' });
  });
});
