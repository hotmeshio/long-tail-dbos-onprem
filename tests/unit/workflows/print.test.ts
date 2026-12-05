import { Machines } from '@hotmeshio/long-tail';
import { conditional } from '@hotmeshio/long-tail-dbos';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import * as cell from '../../../src/activities/cell';
import { ESCALATION_SUBTYPE, GANTRY_OP, PRINTER_STATE, ROLE, routeKey } from '../../../src/modules/constants';
import { printFrame } from '../../../src/workflows/print';
import { ORDER_ID } from '../../helpers/order-fixtures';
import { PRINTER, cellPlan, printPlan } from '../../helpers/order-plan-fixture';
import { scriptWaits, waitConfig, waitKeys } from '../../helpers/wait-script';

vi.mock('@hotmeshio/long-tail-dbos', () => ({ conditional: vi.fn() }));
vi.mock('../../../src/lib/durable', () => ({ proxySteps: vi.fn((activities: unknown) => activities), sleepSeconds: vi.fn(async () => undefined) }));
vi.mock('../../../src/activities/cell', () => ({ reservePrinter: vi.fn(), twinRow: vi.fn(), tellTwin: vi.fn(), leastBusy: vi.fn() }));

const { DECISION, HANDOFF_ERROR, signalKeys } = Machines;
const waits = conditional as unknown as Mock;
const reservePrinter = cell.reservePrinter as unknown as Mock;
const twinRow = cell.twinRow as unknown as Mock;
const tellTwin = cell.tellTwin as unknown as Mock;

const ROUTE = routeKey.print(ORDER_ID);
const PRINT = signalKeys.handoff(ROUTE, 0, 1);
const REPRINT = signalKeys.handoff(ROUTE, 0, 2);
const UNLOAD = signalKeys.handoff(ROUTE, 1, 1);
const MANUAL_UNLOAD = signalKeys.handoff(ROUTE, 2, 1);
const SERVICING = signalKeys.handoffError(ROUTE, 0, 1, 1);
const UNLOAD_PLATE = `${ROUTE}-unload-plate`;
const JAM = { errorCode: HANDOFF_ERROR.JAM, detail: 'nozzle clog' };
const PLATE = 'PL-p1s-02-0-4';
const P2 = { ...PRINTER, machineId: 'p1s-02' };
const plan = printPlan();

const print = () => printFrame(ORDER_ID, 'round-48', plan, cellPlan());

beforeEach(() => {
  waits.mockReset();
  reservePrinter.mockReset().mockResolvedValue(null);
  twinRow.mockReset().mockResolvedValue(null);
  tellTwin.mockReset().mockResolvedValue(undefined);
});

describe('printFrame on an idle printer with a plate', () => {
  beforeEach(() => {
    reservePrinter.mockResolvedValue({ station: P2, serialNumber: 'PRN-002', plateId: PLATE });
    twinRow.mockResolvedValue({ id: 'w1', state: PRINTER_STATE.UNLOADING, plateId: PLATE, signalKey: 'twin-p1s-02-key' });
  });

  it('prints on the plate, has the gantry move the plate to the conveyor, and tells the printer twin', async () => {
    scriptWaits(waits, { [PRINT]: { received: true }, [UNLOAD_PLATE]: { accepted: true, status: 'completed' } });
    expect(await print()).toEqual({ done: true, plateId: PLATE });
    expect(waitKeys(waits)).toEqual([PRINT, UNLOAD_PLATE]);
    expect(tellTwin).toHaveBeenCalledWith('twin-p1s-02-key', { unloaded: true, plateId: PLATE });
    expect(reservePrinter).toHaveBeenCalledWith(expect.objectContaining({ fleetId: 'print-1' }), ORDER_ID);
  });

  it('names the fleet, the printer and the plate on the print', async () => {
    scriptWaits(waits, { [PRINT]: { received: true }, [UNLOAD_PLATE]: { status: 'completed' } });
    await print();
    expect(waitConfig(waits, PRINT).metadata).toMatchObject({
      siteId: 'site-1', fleetId: 'print-1', toMachine: 'p1s-02', serialNumber: 'PRN-002', plateId: PLATE,
      units: [{ unitId: ORDER_ID, carrierId: PLATE }],
    });
  });

  it('asks the gantry with a command on its role, naming the printer and the plate', async () => {
    scriptWaits(waits, { [PRINT]: { received: true }, [UNLOAD_PLATE]: { status: 'completed' } });
    await print();
    const command = waitConfig(waits, UNLOAD_PLATE);
    expect(command).toMatchObject({ role: ROLE.GANTRY, type: 'machine-command', timeout: '10m' });
    expect(command.metadata).toMatchObject({ machineId: 'gantry-01', op: GANTRY_OP.UNLOAD_PLATE, args: { printer: 'p1s-02', plateId: PLATE } });
  });

  it('has a person unload the plate when the gantry cannot, then tells the twin', async () => {
    scriptWaits(waits, { [PRINT]: { received: true }, [UNLOAD_PLATE]: { accepted: false, status: 'failed' }, [UNLOAD]: { received: true, unitsGood: 1 } });
    expect(await print()).toEqual({ done: true, plateId: PLATE });
    expect(waitKeys(waits)).toEqual([PRINT, UNLOAD_PLATE, UNLOAD]);
    expect(tellTwin).toHaveBeenCalledWith('twin-p1s-02-key', { unloaded: true, plateId: PLATE, byHand: true });
  });
});

describe('printFrame when no printer comes free', () => {
  it('queues on the fallback printer, with no plate, and a person unloads', async () => {
    scriptWaits(waits, { [PRINT]: { received: true }, [UNLOAD]: { received: true, unitsGood: 1 } });
    expect(await print()).toEqual({ done: true, plateId: null });
    expect(reservePrinter).toHaveBeenCalledTimes(60);
    expect(waitKeys(waits)).toEqual([PRINT, UNLOAD]);
    expect(waitConfig(waits, PRINT).metadata).toMatchObject({ toMachine: 'p1s-01', serialNumber: 'PRN-001', units: [{ unitId: ORDER_ID, carrierId: null }] });
  });

  it('tells the twin when the printer took a plate after the order chose it', async () => {
    twinRow.mockResolvedValue({ id: 'w1', state: PRINTER_STATE.UNLOADING, plateId: 'PL-p1s-01-0-0', signalKey: 'twin-p1s-01-key' });
    scriptWaits(waits, { [PRINT]: { received: true }, [UNLOAD]: { received: true, unitsGood: 1 } });
    await print();
    expect(tellTwin).toHaveBeenCalledWith('twin-p1s-01-key', { unloaded: true, plateId: 'PL-p1s-01-0-0', byHand: true });
  });

  it('opens the print on the printer queue with the frame file', async () => {
    scriptWaits(waits, { [PRINT]: { received: true }, [UNLOAD]: {} });
    await print();
    const config = waitConfig(waits, PRINT);
    expect(config).toMatchObject({ role: ROLE.PRINTER_FLEET, subtype: ESCALATION_SUBTYPE.PRINTING, timeout: '4h' });
    expect(config.description).toBe(`Print the round-48 frame for order ${ORDER_ID} on p1s-01`);
    expect(config.metadata).toMatchObject({ orderId: ORDER_ID, orderRef: ORDER_ID, model: 'model-b', artifactUrl: plan.artifactUrl, artifactSha256: plan.artifactSha256 });
  });

  it('opens the unload for the unload people, from the printer', async () => {
    scriptWaits(waits, { [PRINT]: { received: true }, [UNLOAD]: {} });
    await print();
    const config = waitConfig(waits, UNLOAD);
    expect(config).toMatchObject({ role: ROLE.PRINT_UNLOAD, subtype: ESCALATION_SUBTYPE.UNLOAD });
    expect(config.metadata).toMatchObject({ fromMachine: 'p1s-01', toMachine: null, serialNumber: 'PRN-001', artifactUrl: null });
  });

  it('ends the order when the unloader finds no good frame', async () => {
    scriptWaits(waits, { [PRINT]: { received: true }, [UNLOAD]: { received: true, unitsGood: 0, note: 'warped' } });
    expect(await print()).toEqual({ done: false, notes: 'warped', plateId: null });
  });

  it('sends a stopped print to servicing and prints again on retry', async () => {
    scriptWaits(waits, { [PRINT]: JAM, [SERVICING]: { decision: DECISION.RETRY }, [REPRINT]: { received: true }, [UNLOAD]: {} });
    expect(await print()).toEqual({ done: true, plateId: null });
    expect(waitKeys(waits)).toEqual([PRINT, SERVICING, REPRINT, UNLOAD]);
    expect(waitConfig(waits, SERVICING)).toMatchObject({ role: ROLE.PRINT_SERVICING, subtype: HANDOFF_ERROR.JAM });
    expect(waitConfig(waits, UNLOAD).metadata.senderJobId).toBe(`${ROUTE}-p1s-01-a2`);
  });

  it('unloads by hand when servicing chooses manual', async () => {
    scriptWaits(waits, { [PRINT]: JAM, [SERVICING]: { decision: DECISION.MANUAL }, [MANUAL_UNLOAD]: { received: true } });
    expect(await print()).toEqual({ done: true });
    expect(waitConfig(waits, MANUAL_UNLOAD).metadata.fromMachine).toBeNull();
  });

  it('ends the order with the servicing note on scrap, or the failure detail', async () => {
    scriptWaits(waits, { [PRINT]: JAM, [SERVICING]: { decision: DECISION.SCRAP, note: 'spool ran out' } });
    expect(await print()).toEqual({ done: false, notes: 'spool ran out' });
    waits.mockReset();
    scriptWaits(waits, { [PRINT]: JAM, [SERVICING]: { decision: DECISION.SCRAP } });
    expect(await print()).toEqual({ done: false, notes: 'nozzle clog' });
  });
});
