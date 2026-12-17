import { conditional } from '@hotmeshio/long-tail-dbos';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import * as needs from '../../../../../src/activities/escalations/needs';
import * as files from '../../../../../src/activities/machines/printer-files';
import { HARVEST_CANCELLED_CODE, OUTCOME, PRINTER_STATE, ROLE, ROW_TYPE } from '../../../../../src/modules/constants';
import { FRAME_VERDICT, NOT_PICKED_CODE, PRINTER_VERDICT } from '../../../../../src/modules/manual-line';
import { printerTwin, type PrinterTwinInput } from '../../../../../src/workflows/twins/printer/printer-twin';
import { scriptWaits, waitConfig, waitKeys } from '../../../../helpers/wait-script';

vi.mock('@dbos-inc/dbos-sdk', () => ({
  DBOS: { registerWorkflow: vi.fn((fn: unknown) => fn), startWorkflow: vi.fn(() => vi.fn()) },
  Error: { DBOSWorkflowCancelledError: class extends Error {} },
}));
vi.mock('@hotmeshio/long-tail-dbos', () => ({ conditional: vi.fn() }));
vi.mock('../../../../../src/lib/durable', () => ({ proxySteps: vi.fn((activities: unknown) => activities), STEP_ONCE: {} }));
vi.mock('../../../../../src/activities/knowledge', () => ({ pinLookups: vi.fn(async (ids: string[]) => Object.fromEntries(ids.map((id) => [id, { version: 1, data: {} }]))) }));
vi.mock('../../../../../src/workflows/twins/twin-restart', () => ({ registerTwin: vi.fn((fn: unknown) => fn) }));
vi.mock('../../../../../src/activities/escalations/needs', () => ({
  cancelNeedOf: vi.fn(), resolveNeedAs: vi.fn(async () => true), stamp: vi.fn(async () => '2026-12-15T10:00:00.000Z'),
}));
vi.mock('../../../../../src/activities/machines/printer-files', () => ({ stageOnPrinter: vi.fn(), clearFromPrinter: vi.fn() }));
vi.mock('../../../../../src/activities/machines/handoff', () => ({ openHandoff: vi.fn() }));
vi.mock('../../../../../src/activities/machines/fleet', () => ({
  readMachine: vi.fn(async () => ({ machineId: 'p1s-05', line: 'line-02', attributes: { position: 1, cell: 'manual-print', filament: 'PLA', nozzle: '0.4' } })),
  changeMachine: vi.fn(async () => ({ ok: true, machine: {} })),
}));

const waits = conditional as unknown as Mock;
const ID = 'twin-p1s-05';
const JOB = { needId: 'need-5', unitId: 'S-1001-A-1', orderId: 'S-1001-A', salesOrderId: 'S-1001', gcodeUrl: 'u', sha256: 's', attempt: 2, file: { name: 'S-1001-A-1-2.gcode.3mf', url: 'f' } };
const PICK = `${ID}-1-harvesting`;
const GOOD = { frame: FRAME_VERDICT.GOOD, printer: PRINTER_VERDICT.KEEP };
const input = (overrides: Partial<PrinterTwinInput> = {}): PrinterTwinInput => ({
  siteId: 'site-1', fleetId: 'printer', machineId: 'p1s-05', serialNumber: 'PRN-005', printTimeout: '6h', plateless: true, ...overrides,
});
const printed = () => input({ state: PRINTER_STATE.HARVESTING, job: JOB, unitId: 'S-1001-A-1' });

beforeEach(() => {
  waits.mockReset();
  vi.mocked(needs.resolveNeedAs).mockClear();
  vi.mocked(files.clearFromPrinter).mockClear();
});

describe('a printer on the manual line', () => {
  it('starts idle: it prints on its own bed and never asks for a plate', async () => {
    scriptWaits(waits, { [`${ID}-1-idling`]: null });
    await printerTwin(input());
    expect(waitKeys(waits)).toEqual([`${ID}-1-idling`]);
  });

  it('ends the unit\'s print need when the frame is printed, then parks the frame\'s harvest row', async () => {
    scriptWaits(waits, { [PICK]: GOOD, [`${ID}-2-idling`]: null });
    await printerTwin(printed());
    expect(needs.resolveNeedAs).toHaveBeenCalledWith('line-controller-site-1-printer', 'need-5', { outcome: OUTCOME.DONE, serialNumber: 'PRN-005' });
    expect(vi.mocked(needs.resolveNeedAs).mock.invocationCallOrder[0]).toBeLessThan(waits.mock.invocationCallOrder[0]);
    expect(waitConfig(waits, PICK)).toMatchObject({
      role: ROLE.PRINT_HARVESTING,
      type: ROW_TYPE.NEED,
      subtype: PRINTER_STATE.HARVESTING,
      description: 'S-1001-A-1 on PRN-005 needs harvesting',
      metadata: { machineId: 'p1s-05', serialNumber: 'PRN-005', unitId: 'S-1001-A-1', salesOrderId: 'S-1001', attempt: 2, machineState: PRINTER_STATE.HARVESTING },
      envelope: { formDefaults: GOOD },
      signalKey: PICK,
    });
  });

  it("carries the reasons its generation pinned, so the frame's form can say why a frame or the printer is bad", async () => {
    scriptWaits(waits, { [PICK]: GOOD, [`${ID}-2-idling`]: null });
    await printerTwin(printed());
    expect(waitConfig(waits, PICK).lookups.map((ref: { as: string }) => ref.as)).toEqual(['serviceReasons', 'defects', 'printFails']);
  });

  it('takes the file off its card and goes back to idle once the frame is answered, good or bad', async () => {
    scriptWaits(waits, { [PICK]: { frame: FRAME_VERDICT.BAD, failReason: 'warping', printer: PRINTER_VERDICT.KEEP }, [`${ID}-2-idling`]: null });
    await printerTwin(printed());
    expect(files.clearFromPrinter).toHaveBeenCalledWith('p1s-05', 'S-1001-A-1-2.gcode.3mf');
    expect(waitConfig(waits, `${ID}-2-idling`).metadata).toMatchObject({ carrierId: null });
  });

  it('goes for repair with the harvester\'s reason and note, whatever the frame\'s verdict', async () => {
    const repair = { frame: FRAME_VERDICT.GOOD, printer: PRINTER_VERDICT.REPAIR, repairReason: 'nozzle-clog', note: 'stringing on every print' };
    scriptWaits(waits, { [PICK]: repair, [`${ID}-2-${PRINTER_STATE.SERVICING}`]: null });
    await printerTwin(printed());
    expect(waitConfig(waits, `${ID}-2-${PRINTER_STATE.SERVICING}`).description).toBe('PRN-005 needs servicing: sent-for-repair:nozzle-clog');
  });

  it('goes to servicing when its frame\'s row is cancelled or expires', async () => {
    scriptWaits(waits, { [PICK]: null, [`${ID}-2-${PRINTER_STATE.SERVICING}`]: null });
    await printerTwin(printed());
    expect(waitConfig(waits, `${ID}-2-${PRINTER_STATE.SERVICING}`).metadata).toMatchObject({ code: HARVEST_CANCELLED_CODE });
    waits.mockReset();
    scriptWaits(waits, { [PICK]: false, [`${ID}-2-${PRINTER_STATE.SERVICING}`]: null });
    await printerTwin(printed());
    expect(waitConfig(waits, `${ID}-2-${PRINTER_STATE.SERVICING}`).metadata).toMatchObject({ code: NOT_PICKED_CODE });
  });

  it('comes back from servicing idle on its own bed', async () => {
    scriptWaits(waits, { [`${ID}-1-${PRINTER_STATE.SERVICING}`]: { note: 'cleaned' }, [`${ID}-2-idling`]: null });
    await printerTwin(input({ state: PRINTER_STATE.SERVICING, code: 'print-failed' }));
    expect(waitKeys(waits).at(-1)).toBe(`${ID}-2-idling`);
  });
});
