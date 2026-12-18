import { conditional } from '@hotmeshio/long-tail-dbos';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import * as needs from '../../../../../src/activities/escalations/needs';
import * as files from '../../../../../src/activities/machines/printer-files';
import { GANTRY_FAIL, GANTRY_MOVE, OUTCOME, PRINTER_STATE, STOP_KIND } from '../../../../../src/modules/constants';
import { printerTwin, type PrinterTwinInput } from '../../../../../src/workflows/twins/printer/printer-twin';
import { scriptWaits, waitConfig } from '../../../../helpers/wait-script';

vi.mock('@dbos-inc/dbos-sdk', () => ({
  DBOS: { registerWorkflow: vi.fn((fn: unknown) => fn), startWorkflow: vi.fn(() => vi.fn()) },
  Error: { DBOSWorkflowCancelledError: class extends Error {} },
}));
vi.mock('@hotmeshio/long-tail-dbos', () => ({ conditional: vi.fn() }));
vi.mock('../../../../../src/lib/durable', () => ({ proxySteps: vi.fn((activities: unknown) => activities), STEP_ONCE: {} }));
vi.mock('../../../../../src/activities/knowledge', () => ({ pinLookups: vi.fn(async (ids: string[]) => Object.fromEntries(ids.map((id) => [id, { version: 1, data: {} }]))) }));
vi.mock('../../../../../src/workflows/twins/twin-restart', () => ({ registerTwin: vi.fn((fn: unknown) => fn) }));
vi.mock('../../../../../src/activities/escalations/needs', () => ({
  cancelNeedOf: vi.fn(), resolveNeedAs: vi.fn(async () => true), stamp: vi.fn(async () => '2026-12-09T10:00:00.000Z'),
}));
vi.mock('../../../../../src/activities/machines/printer-files', () => ({ stageOnPrinter: vi.fn(), clearFromPrinter: vi.fn() }));
vi.mock('../../../../../src/activities/machines/handoff', () => ({ openHandoff: vi.fn() }));
vi.mock('../../../../../src/activities/machines/fleet', () => ({
  readMachine: vi.fn(async () => ({ machineId: 'p1s-01', line: 'line-01', attributes: { position: 1, cell: 'print', filament: 'PLA', nozzle: '0.4' } })),
  changeMachine: vi.fn(async () => ({ ok: true, machine: {} })),
}));

const waits = conditional as unknown as Mock;
const ID = 'twin-p1s-01';
const JOB = { needId: 'need-1', unitId: 'T-9001-1', orderId: 'T-9001', gcodeUrl: 'u', sha256: 's', attempt: 1, jobId: `${ID}-0-printing` };
const input = (overrides: Partial<PrinterTwinInput>): PrinterTwinInput => ({
  siteId: 'site-1', fleetId: 'printer', machineId: 'p1s-01', serialNumber: 'PRN-001',
  printTimeout: '6h', ...overrides,
});
const harvesting = () => input({ state: PRINTER_STATE.HARVESTING, carrierId: 'PL-1', job: JOB, unitId: 'T-9001-1' });

beforeEach(() => {
  waits.mockReset();
  vi.mocked(needs.resolveNeedAs).mockClear();
});

describe('the printer asks the gantry', () => {
  it('asks for an unload on a harvest, naming the plate it expects aboard', async () => {
    scriptWaits(waits, { [`${ID}-1-harvesting`]: false, [`${ID}-2-harvesting`]: null, [`${ID}-3-${PRINTER_STATE.SERVICING}`]: null });
    await printerTwin(harvesting());
    expect(waitConfig(waits, `${ID}-1-harvesting`).metadata).toMatchObject({ kind: STOP_KIND.HARVEST, move: GANTRY_MOVE.UNLOAD, carrierId: 'PL-1', unitId: 'T-9001-1' });
    expect(waitConfig(waits, `${ID}-1-harvesting`).metadata).not.toHaveProperty('reload');
  });

  it('asks for a load on a bare bed', async () => {
    scriptWaits(waits, { [`${ID}-1-plating`]: null });
    await printerTwin(input({ state: PRINTER_STATE.PLATING }));
    expect(waitConfig(waits, `${ID}-1-plating`).metadata).toMatchObject({ kind: STOP_KIND.PLATE, move: GANTRY_MOVE.LOAD });
  });
});

describe('a harvest ends the unit\'s print', () => {
  it('names the plate the gantry read at pick, and idles on the plate it seated', async () => {
    scriptWaits(waits, {
      [`${ID}-1-harvesting`]: { outcome: OUTCOME.DONE, carrierId: 'PL-NEW', pickedCarrierId: 'PL-1' },
      [`${ID}-2-idling`]: null,
    });
    await printerTwin(harvesting());
    expect(needs.resolveNeedAs).toHaveBeenCalledWith('line-controller-site-1-printer', 'need-1', { outcome: OUTCOME.DONE, carrierId: 'PL-1', serialNumber: 'PRN-001' });
    expect(waitConfig(waits, `${ID}-2-idling`).metadata).toMatchObject({ carrierId: 'PL-NEW' });
  });

  it('follows the plate the gantry read when it differs, and keeps the plate it expected', async () => {
    scriptWaits(waits, {
      [`${ID}-1-harvesting`]: { outcome: OUTCOME.DONE, carrierId: 'PL-NEW', pickedCarrierId: 'PL-READ' },
      [`${ID}-2-idling`]: null,
    });
    await printerTwin(harvesting());
    expect(needs.resolveNeedAs).toHaveBeenCalledWith(expect.any(String), 'need-1', {
      outcome: OUTCOME.DONE, carrierId: 'PL-READ', serialNumber: 'PRN-001', expectedCarrierId: 'PL-1',
    });
  });

  it('keeps the expected plate when the gantry names none', async () => {
    scriptWaits(waits, { [`${ID}-1-harvesting`]: { outcome: OUTCOME.DONE, carrierId: 'PL-NEW' }, [`${ID}-2-idling`]: null });
    await printerTwin(harvesting());
    expect(needs.resolveNeedAs).toHaveBeenCalledWith(expect.any(String), 'need-1', { outcome: OUTCOME.DONE, carrierId: 'PL-1', serialNumber: 'PRN-001' });
  });
});

describe('a harvest the gantry could not finish', () => {
  const FILE = { name: 'T-9001-1-1.gcode.3mf', url: 'u' };
  const aboard = () => input({ state: PRINTER_STATE.HARVESTING, carrierId: 'PL-1', job: { ...JOB, file: FILE }, unitId: 'T-9001-1' });

  it('a bed with no part scraps the print and sends the printer to servicing with the code', async () => {
    scriptWaits(waits, {
      [`${ID}-1-harvesting`]: { outcome: OUTCOME.FAILED, code: GANTRY_FAIL.NO_PART_ON_BED },
      [`${ID}-2-${PRINTER_STATE.SERVICING}`]: null,
    });
    await printerTwin(aboard());
    expect(needs.resolveNeedAs).toHaveBeenCalledWith(expect.any(String), 'need-1', { outcome: OUTCOME.FAILED, code: GANTRY_FAIL.NO_PART_ON_BED, serialNumber: 'PRN-001' });
    expect(files.clearFromPrinter).toHaveBeenCalledWith('p1s-01', FILE.name);
    expect(waitConfig(waits, `${ID}-2-${PRINTER_STATE.SERVICING}`).metadata).toMatchObject({ code: GANTRY_FAIL.NO_PART_ON_BED, unitId: 'T-9001-1', carrierId: 'PL-1' });
  });

  it('a warning about the printer gives the print up and sends the printer to servicing, not back to the gantry', async () => {
    scriptWaits(waits, {
      [`${ID}-1-harvesting`]: { outcome: OUTCOME.FAILED, code: 'PRINTER-DOOR', atPrinter: true },
      [`${ID}-2-${PRINTER_STATE.SERVICING}`]: null,
    });
    await printerTwin(aboard());
    expect(needs.resolveNeedAs).toHaveBeenCalledWith(expect.any(String), 'need-1', { outcome: OUTCOME.FAILED, code: 'PRINTER-DOOR', serialNumber: 'PRN-001' });
    expect(waitConfig(waits, `${ID}-2-${PRINTER_STATE.SERVICING}`).metadata).toMatchObject({ code: 'PRINTER-DOOR' });
  });

  it('a plate the gantry picked before it failed is lost, and the bare printer asks for a blank', async () => {
    scriptWaits(waits, {
      [`${ID}-1-harvesting`]: { outcome: OUTCOME.FAILED, code: 'GANTRY-JAM', pickedCarrierId: 'PL-1' },
      [`${ID}-2-plating`]: null,
    });
    await printerTwin(aboard());
    expect(needs.resolveNeedAs).toHaveBeenCalledWith(expect.any(String), 'need-1', { outcome: OUTCOME.LOST, code: 'GANTRY-JAM', serialNumber: 'PRN-001' });
    expect(waitConfig(waits, `${ID}-2-plating`).metadata).toMatchObject({ kind: STOP_KIND.PLATE });
  });

  it('a failure before any pick leaves the plate aboard, and the printer asks again', async () => {
    scriptWaits(waits, {
      [`${ID}-1-harvesting`]: { outcome: OUTCOME.FAILED, code: 'INVALID_PAYLOAD' },
      [`${ID}-2-harvesting`]: null,
      [`${ID}-3-${PRINTER_STATE.SERVICING}`]: null,
    });
    await printerTwin(aboard());
    expect(needs.resolveNeedAs).not.toHaveBeenCalled();
    expect(waitConfig(waits, `${ID}-2-harvesting`).metadata).toMatchObject({ carrierId: 'PL-1', unitId: 'T-9001-1' });
  });
});
