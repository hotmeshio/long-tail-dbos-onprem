import { conditional } from '@hotmeshio/long-tail-dbos';
import { Machines } from '@hotmeshio/long-tail';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import * as fleet from '../../../../../src/activities/machines/fleet';
import * as needs from '../../../../../src/activities/escalations/needs';
import { PRINTER_STATE } from '../../../../../src/modules/constants';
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
  cancelNeedOf: vi.fn(), resolveNeedAs: vi.fn(async () => true), stamp: vi.fn(async () => '2026-12-13T10:00:00.000Z'),
}));
vi.mock('../../../../../src/activities/machines/printer-files', () => ({ stageOnPrinter: vi.fn(), clearFromPrinter: vi.fn() }));
vi.mock('../../../../../src/activities/machines/handoff', () => ({ openHandoff: vi.fn() }));
vi.mock('../../../../../src/activities/machines/fleet', () => ({ readMachine: vi.fn(), changeMachine: vi.fn() }));

// Signing a printer back from servicing: its settings as they stand are filled
// in, the ones that changed go to the registry, and a change the fleet refuses
// is asked again with the reason and the person's answers kept.

const waits = conditional as unknown as Mock;
const ID = 'twin-p1s-01';
const SERVICE = `${ID}-1-${PRINTER_STATE.SERVICING}`;
const STORED = { machineId: 'p1s-01', line: 'line-01', attributes: { position: 3, cell: 'print', filament: 'PLA', nozzle: '0.4', model: 'P1S' } };
const input = (overrides: Partial<PrinterTwinInput> = {}): PrinterTwinInput => ({
  siteId: 'site-1', fleetId: 'printer', machineId: 'p1s-01', serialNumber: 'PRN-001', printTimeout: '6h',
  state: PRINTER_STATE.SERVICING, carrierId: 'PL-1', ...overrides,
});

beforeEach(() => {
  waits.mockReset();
  vi.mocked(fleet.readMachine).mockReset().mockResolvedValue(STORED as never);
  vi.mocked(fleet.changeMachine).mockReset().mockResolvedValue({ ok: true, machine: STORED } as never);
  vi.mocked(needs.resolveNeedAs).mockClear();
});

describe('signing a printer back from servicing', () => {
  it('fills in its settings as they stand, and changes nothing when none changed', async () => {
    scriptWaits(waits, { [SERVICE]: { carrierId: 'PL-2', line: 'line-01', position: 3, filament: 'PLA' }, [`${ID}-2-idling`]: null });
    await printerTwin(input());
    expect(waitConfig(waits, SERVICE).envelope).toEqual({ formDefaults: { line: 'line-01', position: 3, cell: 'print', filament: 'PLA', nozzle: '0.4' } });
    expect(fleet.changeMachine).not.toHaveBeenCalled();
    expect(waitConfig(waits, `${ID}-2-idling`).metadata).toMatchObject({ carrierId: 'PL-2' });
  });

  it('moves it to another line, position and cell before it offers itself again', async () => {
    scriptWaits(waits, { [SERVICE]: { carrierId: 'PL-2', line: 'line-03', position: 1, cell: 'addon', filament: 'PLA' }, [`${ID}-2-idling`]: null });
    await printerTwin(input());
    expect(fleet.changeMachine).toHaveBeenCalledWith('printer', 'p1s-01', { line: 'line-03', attributes: { set: { position: 1, cell: 'addon' } } });
    expect(waits.mock.calls.map(([key]) => key)).toEqual([SERVICE, `${ID}-2-idling`]);
  });

  it('asks again with the fleet\'s reason and the answers kept when the change is refused', async () => {
    const refusal = 'p1s-01 and p1s-02 share line=line-03, position=1; the fleet allows one machine for each';
    vi.mocked(fleet.changeMachine).mockResolvedValueOnce({ ok: false, refusal } as never);
    const first = { carrierId: 'PL-2', line: 'line-03', position: 1 };
    scriptWaits(waits, { [SERVICE]: first, [`${SERVICE}-ask-1`]: { ...first, position: 2 }, [`${ID}-2-idling`]: null });
    await printerTwin(input());
    const again = waitConfig(waits, `${SERVICE}-ask-1`);
    expect(again.description).toBe(`PRN-001 needs servicing: ${refusal}`);
    expect(again.metadata).toMatchObject({ refusal });
    expect(again.envelope).toEqual({ formDefaults: first });
    expect(vi.mocked(fleet.changeMachine).mock.calls[1][2]).toEqual({ line: 'line-03', attributes: { set: { position: 2 } } });
  });

  it('gives up a paused print when the printer moves to another line, even when asked to resume it', async () => {
    const job = { needId: 'need-1', unitId: 'T-1-1', orderId: 'T-1', gcodeUrl: 'u', sha256: 's', attempt: 1, jobId: `${ID}-0-printing`, paused: true, file: { name: 'T-1-1.3mf', url: 'ftps://x' } };
    scriptWaits(waits, {
      [SERVICE]: { print: 'resume', carrierId: 'PL-1', line: 'line-03' },
      [`${SERVICE}-stop`]: { accepted: true },
      [`${ID}-2-idling`]: null,
    });
    await printerTwin(input({ job, unitId: job.unitId, code: '07FF-8011' }));
    expect((waitConfig(waits, `${SERVICE}-stop`).metadata as Record<string, unknown>).op).toBe(Machines.OP.CANCEL);
    expect(waits.mock.calls.some(([key]) => key === `${SERVICE}-resume`)).toBe(false);
    expect(needs.resolveNeedAs).toHaveBeenCalledWith(expect.any(String), 'need-1', expect.objectContaining({ code: '07FF-8011' }));
  });
});
