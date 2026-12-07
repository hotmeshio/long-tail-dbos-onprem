import { DBOS } from '@dbos-inc/dbos-sdk';
import { conditional } from '@hotmeshio/long-tail-dbos';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import * as binActivities from '../../../../src/activities/escalations/bin';
import { ESCALATION_SUBTYPE, ESCALATION_TYPE, ROLE, SHIP_VIA, TRIGGER, binWaitKey, binWorkflowId } from '../../../../src/modules/constants';
import { openBin, rollupBin, rollupBinWorkflow } from '../../../../src/workflows/order/rollup-bin';
import { scriptWaits, waitConfig } from '../../../helpers/wait-script';

const startBin = vi.hoisted(() => vi.fn());
vi.mock('@dbos-inc/dbos-sdk', () => ({
  DBOS: { registerWorkflow: vi.fn((fn: unknown) => fn), startWorkflow: vi.fn(() => startBin) },
}));
vi.mock('@hotmeshio/long-tail-dbos', () => ({ conditional: vi.fn() }));
vi.mock('../../../../src/lib/durable', () => ({ proxySteps: vi.fn((activities: unknown) => activities) }));
vi.mock('../../../../src/activities/escalations/bin', () => ({ binGeneration: vi.fn(), waitingPackages: vi.fn() }));

const waits = conditional as unknown as Mock;
const startWorkflow = DBOS.startWorkflow as unknown as Mock;
const binGeneration = vi.mocked(binActivities.binGeneration);
const waitingPackages = vi.mocked(binActivities.waitingPackages);
const input = { binKey: 'bin-7', fill: 'rollup-bin-7-g2', destination: 'Portland', max: 12, timeout: '4h' };
const BIN = binWaitKey('bin-7');
const ITEMS = [{ itemKey: 'A-1042' }, { itemKey: 'A-1043' }];

const NEXT = binWorkflowId('bin-7', 3);

beforeEach(() => {
  for (const mock of [waits, startWorkflow, startBin, binGeneration, waitingPackages]) mock.mockReset();
  startWorkflow.mockReturnValue(startBin);
  binGeneration.mockResolvedValue(3);
  waitingPackages.mockResolvedValue(0);
});

describe('openBin', () => {
  it('starts the current fill under its own workflow id and names it', async () => {
    expect(await openBin(input)).toBe(NEXT);
    expect(binGeneration).toHaveBeenCalledWith('bin-7');
    expect(startWorkflow).toHaveBeenCalledWith(rollupBinWorkflow, { workflowID: NEXT });
    expect(startBin).toHaveBeenCalledWith({ binKey: 'bin-7', fill: NEXT, destination: 'Portland', max: 12, timeout: '4h' });
  });
});

describe('rollupBin', () => {
  it('opens one accumulating row on the bin queue, keyed by its fill', async () => {
    scriptWaits(waits, { [BIN]: false });
    await rollupBin(input);
    expect(waitConfig(waits, BIN)).toMatchObject({
      role: ROLE.BIN,
      type: ESCALATION_TYPE.ROLLUP,
      subtype: ESCALATION_SUBTYPE.BIN,
      description: 'Boxed orders for Portland. Ships at 12 packages or at the carrier pickup.',
      metadata: { binKey: 'bin-7', binFill: 'rollup-bin-7-g2', destination: 'Portland' },
      accumulate: { max: 12 },
      timeout: '4h',
    });
  });

  it('ships a full bin at the pickup, with the orders in it', async () => {
    scriptWaits(waits, { [BIN]: { $trigger: TRIGGER.COUNT, $accumulated: ITEMS } });
    expect(await rollupBin(input)).toEqual({ binKey: 'bin-7', shipped: true, trigger: TRIGGER.COUNT, shipVia: SHIP_VIA.PICKUP, orders: ['A-1042', 'A-1043'] });
  });

  it('ships what the bin holds when the pickup time comes', async () => {
    scriptWaits(waits, { [BIN]: { $trigger: TRIGGER.TIMEOUT, $accumulated: ITEMS.slice(0, 1) } });
    expect(await rollupBin(input)).toMatchObject({ shipped: true, shipVia: SHIP_VIA.PICKUP, orders: ['A-1042'] });
  });

  it('ships the way the shift lead chose when resolved early', async () => {
    scriptWaits(waits, { [BIN]: { $trigger: TRIGGER.RESOLVE, $accumulated: ITEMS, shipVia: SHIP_VIA.PICKUP } });
    expect((await rollupBin(input)).shipVia).toBe(SHIP_VIA.PICKUP);
  });

  it('ships by courier when an early resolve names no way', async () => {
    scriptWaits(waits, { [BIN]: { $trigger: TRIGGER.RESOLVE, $accumulated: [] } });
    expect(await rollupBin(input)).toMatchObject({ shipVia: SHIP_VIA.COURIER, orders: [] });
  });

  it('reports a bin that closed without shipping', async () => {
    scriptWaits(waits, { [BIN]: null });
    expect(await rollupBin(input)).toEqual({ binKey: 'bin-7', shipped: false });
  });

  it('opens the next fill when boxed orders still wait as it closes', async () => {
    waitingPackages.mockResolvedValue(2);
    scriptWaits(waits, { [BIN]: { $trigger: TRIGGER.COUNT, $accumulated: ITEMS } });
    await rollupBin(input);
    expect(waitingPackages).toHaveBeenCalledWith('bin-7');
    expect(startBin).toHaveBeenCalledWith({ binKey: 'bin-7', fill: NEXT, destination: 'Portland', max: 12, timeout: '4h' });
    expect(waits.mock.invocationCallOrder[0]).toBeLessThan(startBin.mock.invocationCallOrder[0]);
  });

  it('stays closed when no boxed order waits', async () => {
    scriptWaits(waits, { [BIN]: { $trigger: TRIGGER.COUNT, $accumulated: ITEMS } });
    await rollupBin(input);
    expect(startWorkflow).not.toHaveBeenCalled();
  });
});
