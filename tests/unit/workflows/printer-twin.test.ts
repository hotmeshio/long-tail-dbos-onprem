import { conditional } from '@hotmeshio/long-tail-dbos';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import * as cell from '../../../src/activities/cell';
import { GANTRY_OP, PRINTER_STATE, ROLE } from '../../../src/modules/constants';
import { scriptWaits, waitConfig, waitKeys } from '../../helpers/wait-script';

const dbos = vi.hoisted(() => {
  process.env.TWIN_STATES_PER_RUN = '6';
  return { startWorkflow: vi.fn(() => vi.fn(async () => undefined)) };
});
vi.mock('@dbos-inc/dbos-sdk', () => ({ DBOS: { registerWorkflow: vi.fn((fn: unknown) => fn), startWorkflow: dbos.startWorkflow } }));
vi.mock('@hotmeshio/long-tail-dbos', () => ({ conditional: vi.fn() }));
vi.mock('../../../src/lib/durable', () => ({ proxySteps: vi.fn((activities: unknown) => activities) }));
vi.mock('../../../src/activities/cell', () => ({ holdPrinter: vi.fn(), releaseHold: vi.fn() }));

import { printerTwin, printerTwinRow, twinWorkflowId, type PrinterTwinInput } from '../../../src/workflows/printer-twin';

const waits = conditional as unknown as Mock;
const holdPrinter = cell.holdPrinter as unknown as Mock;
const releaseHold = cell.releaseHold as unknown as Mock;

const printer = { siteId: 'site-1', fleetId: 'print-1', machineId: 'p1s-02', role: ROLE.PRINTER_FLEET };
const gantry = { siteId: 'site-1', fleetId: 'cell-1', machineId: 'gantry-01', role: ROLE.GANTRY };
const input: PrinterTwinInput = { printer, serialNumber: 'PRN-002', gantry, moveTimeout: '10m', serviceEvery: 2 };
const key = (n: number, what: string, generation = 0) => `${twinWorkflowId(printer, generation)}-${n}-${what}`;
const DONE = { accepted: true, status: 'completed', $accumulated: [], $trigger: 'resolve' };
const woke = (matched: string) => ({ matched, aggregate: {}, $accumulated: [], $trigger: 'resolve' });

beforeEach(() => {
  waits.mockReset();
  holdPrinter.mockReset();
  releaseHold.mockReset();
  dbos.startWorkflow.mockClear();
});

describe('printerTwin', () => {
  it('loads a plate, watches the print, holds the printer while its plate waits, and hands on after its run', async () => {
    scriptWaits(waits, {
      [key(0, 'load')]: DONE,
      [key(1, PRINTER_STATE.IDLING)]: woke('on:started'),
      [key(2, PRINTER_STATE.PRINTING)]: woke('on:arrived'),
      [key(3, PRINTER_STATE.UNLOADING)]: { unloaded: true, plateId: 'PL-p1s-02-0-0', $accumulated: [], $trigger: 'resolve' },
      [key(4, 'load')]: DONE,
      [key(5, PRINTER_STATE.IDLING)]: woke('after:1d'),
    });
    const result = await printerTwin(input);
    expect(waitKeys(waits)).toEqual([key(0, 'load'), key(1, 'idling'), key(2, 'printing'), key(3, 'unloading'), key(4, 'load'), key(5, 'idling')]);
    expect(waitConfig(waits, key(0, 'load')).metadata).toMatchObject({ machineId: 'gantry-01', op: GANTRY_OP.LOAD_PLATE, args: { printer: 'p1s-02', plateId: 'PL-p1s-02-0-0' } });
    expect(waitConfig(waits, key(1, 'idling'))).toMatchObject({ type: 'machine-watch', subtype: 'idling', role: ROLE.PRINTER_FLEET });
    expect(waitConfig(waits, key(1, 'idling')).metadata).toMatchObject({ serialNumber: 'PRN-002', plateId: 'PL-p1s-02-0-0', signalKey: key(1, 'idling') });
    expect(holdPrinter).toHaveBeenCalledWith(printer, 'plate PL-p1s-02-0-0 is off; no work until a blank plate is set', key(2, 'hold'));
    expect(releaseHold).toHaveBeenCalledWith(key(2, 'hold'));
    expect(result).toEqual({ machineId: 'p1s-02', state: PRINTER_STATE.IDLING, next: twinWorkflowId(printer, 1) });
    expect(dbos.startWorkflow).toHaveBeenCalledWith(expect.anything(), { workflowID: twinWorkflowId(printer, 1) });
  });

  it('sends a printer due for service to a person before its next plate, showing it unplated', async () => {
    scriptWaits(waits, {
      [key(0, 'service')]: { serviced: true },
      [key(0, 'load')]: DONE,
      [key(1, PRINTER_STATE.IDLING)]: null,
    });
    await printerTwin({ ...input, state: PRINTER_STATE.UNPLATED, prints: 2 });
    const service = waitConfig(waits, key(0, 'service'));
    expect(service).toMatchObject({ role: ROLE.PRINTER_SERVICE, type: 'machine-service', subtype: PRINTER_STATE.UNPLATED });
    expect(service.metadata).toMatchObject({ machineId: 'p1s-02', fleetId: 'print-1', machineState: PRINTER_STATE.UNPLATED });
  });

  it('asks a person to set the plate when the gantry cannot', async () => {
    scriptWaits(waits, {
      [key(0, 'load')]: { accepted: false, status: 'refused' },
      [key(0, 'load-by-hand')]: { serviced: true },
      [key(1, PRINTER_STATE.IDLING)]: null,
    });
    expect(await printerTwin(input)).toEqual({ machineId: 'p1s-02', state: PRINTER_STATE.IDLING, stopped: 'cancelled' });
    expect(waitConfig(waits, key(0, 'load-by-hand')).description).toMatch(/could not set plate PL-p1s-02-0-0/);
  });

  it('stops when the gateway refuses its watch, as when the printer leaves its fleet', async () => {
    scriptWaits(waits, { [key(0, PRINTER_STATE.IDLING)]: { matched: 'refused', refused: true, reason: 'p1s-02 is not in print-1' } });
    expect(await printerTwin({ ...input, state: PRINTER_STATE.IDLING })).toMatchObject({ stopped: 'p1s-02 is not in print-1' });
  });

  it('tags each watch so the printer can be found and its wait ended with news', () => {
    const row = printerTwinRow(input, PRINTER_STATE.PRINTING, 'k', 'PL-1');
    expect(row).toMatchObject({ subtype: 'printing', description: 'p1s-02 printing · PL-1' });
    expect(row.metadata).toMatchObject({ siteId: 'site-1', lineId: 'print-1', machineId: 'p1s-02', serialNumber: 'PRN-002', signalKey: 'k', plateId: 'PL-1' });
  });
});
