import { conditional } from '@hotmeshio/long-tail-dbos';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import * as needs from '../../../../../src/activities/escalations/needs';
import * as files from '../../../../../src/activities/machines/printer-files';
import { OUTCOME, PRINTER_STATE } from '../../../../../src/modules/constants';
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
  cancelNeedOf: vi.fn(), resolveNeedAs: vi.fn(async () => true), stamp: vi.fn(async () => '2026-12-17T10:00:00.000Z'),
}));
vi.mock('../../../../../src/activities/machines/printer-files', () => ({ stageOnPrinter: vi.fn(), clearFromPrinter: vi.fn() }));
vi.mock('../../../../../src/activities/machines/handoff', () => ({ openHandoff: vi.fn() }));
vi.mock('../../../../../src/activities/machines/fleet', () => ({
  readMachine: vi.fn(async () => ({ machineId: 'p1s-01', line: 'line-01', attributes: { position: 1, cell: 'print', filament: 'PLA', nozzle: '0.4' } })),
  changeMachine: vi.fn(async () => ({ ok: true, machine: {} })),
}));

const waits = conditional as unknown as Mock;
const ID = 'twin-p1s-01';
const JOB = { needId: 'need-1', unitId: 'T-9001-1', orderId: 'T-9001', gcodeUrl: 'http://files/T-9001.3mf', sha256: 'abc', attempt: 1, file: { name: 'T-9001-1.gcode.3mf', url: 'ftps://p1s-01/T-9001-1.gcode.3mf' }, jobId: `${ID}-0-printing` };
const printing = (overrides: Partial<PrinterTwinInput> = {}): PrinterTwinInput => ({
  siteId: 'site-1', fleetId: 'printer', machineId: 'p1s-01', serialNumber: 'PRN-001', printTimeout: '10m',
  state: PRINTER_STATE.PRINTING, carrierId: 'PL-1', job: JOB, unitId: JOB.unitId, ...overrides,
});
/** The printing watch as the gateway ends it when it withdrew the job before the printer took it. */
const withdrawn = (code: string) => ({ machineId: 'p1s-01', matched: 'on:withdrawn', aggregate: {}, code, reason: `p1s-01 ${code}` });

beforeEach(() => {
  waits.mockReset();
  vi.mocked(needs.resolveNeedAs).mockClear();
  vi.mocked(files.clearFromPrinter).mockClear();
});

describe('a print job the printer never took', () => {
  it('went silent then said it holds no job: the unit asks again as the same attempt, and the printer idles on its plate', async () => {
    scriptWaits(waits, { [`${ID}-1-printing`]: withdrawn('no-reply'), [`${ID}-2-${PRINTER_STATE.IDLING}`]: null });
    await printerTwin(printing());
    expect(needs.resolveNeedAs).toHaveBeenCalledWith(expect.any(String), 'need-1', { outcome: OUTCOME.UNRESERVED, code: 'no-reply', serialNumber: 'PRN-001' });
    expect(files.clearFromPrinter).toHaveBeenCalledWith('p1s-01', JOB.file.name);
    expect(waitConfig(waits, `${ID}-2-${PRINTER_STATE.IDLING}`)).toBeDefined();
  });

  it('refused it: the unit asks again, and the printer goes to servicing with the code', async () => {
    scriptWaits(waits, { [`${ID}-1-printing`]: withdrawn('dispatch-refused'), [`${ID}-2-${PRINTER_STATE.SERVICING}`]: null });
    await printerTwin(printing());
    expect(needs.resolveNeedAs).toHaveBeenCalledWith(expect.any(String), 'need-1', { outcome: OUTCOME.UNRESERVED, code: 'dispatch-refused', serialNumber: 'PRN-001' });
    expect(waitConfig(waits, `${ID}-2-${PRINTER_STATE.SERVICING}`).metadata).toMatchObject({ code: 'dispatch-refused', unitId: JOB.unitId });
  });

  it('the second in a row sends the printer to servicing, even carried into a new run', async () => {
    scriptWaits(waits, { [`${ID}-1-printing`]: withdrawn('no-reply'), [`${ID}-2-${PRINTER_STATE.SERVICING}`]: null });
    await printerTwin(printing({ unsent: 1 }));
    expect(waitConfig(waits, `${ID}-2-${PRINTER_STATE.SERVICING}`).metadata).toMatchObject({ code: 'no-reply' });
  });

  it('a withdrawal the printer gave itself still fails the print', async () => {
    scriptWaits(waits, { [`${ID}-1-printing`]: { machineId: 'p1s-01', matched: 'on:withdrawn', aggregate: {} }, [`${ID}-2-${PRINTER_STATE.SERVICING}`]: null });
    await printerTwin(printing());
    expect(needs.resolveNeedAs).toHaveBeenCalledWith(expect.any(String), 'need-1', { outcome: OUTCOME.FAILED, code: 'print-failed', serialNumber: 'PRN-001' });
  });
});
