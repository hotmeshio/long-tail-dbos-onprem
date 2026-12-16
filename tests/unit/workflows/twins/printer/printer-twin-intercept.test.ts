import { conditional } from '@hotmeshio/long-tail-dbos';
import { Machines } from '@hotmeshio/long-tail';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import * as needs from '../../../../../src/activities/escalations/needs';
import * as files from '../../../../../src/activities/machines/printer-files';
import * as handoff from '../../../../../src/activities/machines/handoff';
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
  cancelNeedOf: vi.fn(), resolveNeedAs: vi.fn(async () => true), stamp: vi.fn(async () => '2026-12-08T10:00:00.000Z'),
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
const input = (overrides: Partial<PrinterTwinInput>): PrinterTwinInput => ({
  siteId: 'site-1', fleetId: 'printer', machineId: 'p1s-01', serialNumber: 'PRN-001',
  printTimeout: '6h', ...overrides,
});
const opName = (key: string) => (waitConfig(waits, key).metadata as Record<string, unknown>).op;

beforeEach(() => {
  waits.mockReset();
  vi.mocked(needs.resolveNeedAs).mockClear();
  vi.mocked(files.clearFromPrinter).mockClear();
});

describe('a person steps in on a printer', () => {
  it('embeds the printer form on the printing watch, in the envelope, with send home and pause', async () => {
    scriptWaits(waits, { [`${ID}-1-printing`]: null });
    await printerTwin(input({ state: PRINTER_STATE.PRINTING, carrierId: 'PL-1', job: JOB, unitId: JOB.unitId }));
    const config = waitConfig(waits, `${ID}-1-printing`);
    expect(config.formSchema.properties.action['x-lt-options'].map((o: { value: string }) => o.value)).toEqual(['send-home', 'pause']);
    expect(config.envelope.watch).toBeDefined();
    expect(config.metadata).not.toHaveProperty('watch');
    expect(config.metadata).not.toHaveProperty('form_schema');
  });

  it('sent home mid-print: stops the print, fails the order with the reason, and services the printer with what they saw', async () => {
    scriptWaits(waits, {
      [`${ID}-1-printing`]: { action: 'send-home', reason: 'spaghetti', defects: ['stringing'], layer: 42 },
      [`${ID}-1-printing-stop`]: { accepted: true },
      [`${ID}-2-${PRINTER_STATE.SERVICING}`]: null,
    });
    await printerTwin(input({ state: PRINTER_STATE.PRINTING, carrierId: 'PL-1', job: JOB, unitId: JOB.unitId }));
    expect(opName(`${ID}-1-printing-stop`)).toBe(Machines.OP.CANCEL);
    expect(waitConfig(waits, `${ID}-1-printing-stop`).description).toBe('PRN-001 stops T-9001-1');
    expect(waitConfig(waits, `${ID}-1-printing-stop`).metadata.args).toEqual({ jobId: JOB.jobId });
    expect(needs.resolveNeedAs).toHaveBeenCalledWith(expect.any(String), 'need-1', { outcome: OUTCOME.FAILED, code: 'sent-home:spaghetti', serialNumber: 'PRN-001' });
    expect(files.clearFromPrinter).toHaveBeenCalledWith('p1s-01', JOB.file.name);
    const service = waitConfig(waits, `${ID}-2-${PRINTER_STATE.SERVICING}`);
    expect(service.description).toContain('sent-home:spaghetti');
    expect(service.metadata).toMatchObject({ code: 'sent-home:spaghetti', unitId: JOB.unitId });
    expect(service.envelope).toEqual({ formDefaults: { line: 'line-01', position: 1, cell: 'print', filament: 'PLA', nozzle: '0.4', note: 'defects: stringing · layer 42' } });
  });

  it('paused for inspection: holds the print, and servicing can resume it', async () => {
    scriptWaits(waits, {
      [`${ID}-1-printing`]: { action: 'pause', reason: 'warping' },
      [`${ID}-1-printing-pause`]: { accepted: true },
      [`${ID}-2-${PRINTER_STATE.SERVICING}`]: { print: 'resume' },
      [`${ID}-2-${PRINTER_STATE.SERVICING}-resume`]: { accepted: true },
      [`${ID}-3-printing`]: null,
    });
    await printerTwin(input({ state: PRINTER_STATE.PRINTING, carrierId: 'PL-1', job: JOB, unitId: JOB.unitId }));
    expect(opName(`${ID}-1-printing-pause`)).toBe(Machines.OP.PAUSE);
    expect(waitConfig(waits, `${ID}-2-${PRINTER_STATE.SERVICING}`).metadata).toMatchObject({ code: 'paused:warping', printAboard: true });
    expect(opName(`${ID}-2-${PRINTER_STATE.SERVICING}-resume`)).toBe(Machines.OP.RESUME);
    expect(needs.resolveNeedAs).not.toHaveBeenCalled();
  });

  it('sent home while idle: leaves the pool for servicing with the reason', async () => {
    scriptWaits(waits, { [`${ID}-1-idling`]: { action: 'send-home', reason: 'nozzle-clog' }, [`${ID}-2-${PRINTER_STATE.SERVICING}`]: null });
    await printerTwin(input({ state: PRINTER_STATE.IDLING, carrierId: 'PL-1' }));
    expect(waitConfig(waits, `${ID}-1-idling`).formSchema.properties.action['x-lt-options'].map((o: { value: string }) => o.value)).toEqual(['send-home']);
    expect(waitConfig(waits, `${ID}-2-${PRINTER_STATE.SERVICING}`).metadata).toMatchObject({ code: 'sent-home:nozzle-clog', carrierId: 'PL-1' });
  });

  it('sent home while waiting for a plate: services the printer with what they wrote', async () => {
    scriptWaits(waits, { [`${ID}-1-plating`]: { action: 'send-home', reason: 'other', reasonDetail: 'bed is cracked' }, [`${ID}-2-${PRINTER_STATE.SERVICING}`]: null });
    await printerTwin(input({ state: PRINTER_STATE.PLATING }));
    expect(waitConfig(waits, `${ID}-1-plating`).formSchema).toBeDefined();
    expect(waitConfig(waits, `${ID}-1-plating`).lookups).toEqual([
      { domain: 'printer', key: 'service-reasons', version: 1, as: 'serviceReasons' },
      { domain: 'printer', key: 'defects', version: 1, as: 'defects' },
    ]);
    const service = waitConfig(waits, `${ID}-2-${PRINTER_STATE.SERVICING}`);
    expect(service.metadata.code).toBe('sent-home:other');
    expect(service.envelope).toEqual({ formDefaults: { line: 'line-01', position: 1, cell: 'print', filament: 'PLA', nozzle: '0.4', note: 'bed is cracked' } });
  });

  it('still binds an order from the broker, which carries no action, and keeps progress on the print watch alone', async () => {
    scriptWaits(waits, { [`${ID}-1-idling`]: { needId: 'need-2', unitId: 'T-9002', gcodeUrl: 'u', sha256: 's' }, [`${ID}-2-printing`]: null });
    vi.mocked(files.stageOnPrinter).mockResolvedValue({ ok: true, name: 'T-9002-1.gcode.3mf', url: 'ftps://x' } as never);
    await printerTwin(input({ state: PRINTER_STATE.IDLING, carrierId: 'PL-1' }));
    expect(waitConfig(waits, `${ID}-2-printing`).metadata).toMatchObject({ unitId: 'T-9002', orderId: 'T-9002' });
    const parked = vi.mocked(handoff.openHandoff).mock.calls[0][0];
    expect(parked).toMatchObject({ description: "PRN-001 has T-9002's print job", workflow_id: ID, workflow_type: 'printerTwin' });
    expect(parked).not.toHaveProperty('task_queue');
    expect(waitConfig(waits, `${ID}-2-printing`).description).toBe('PRN-001 is printing T-9002');
    expect(waitConfig(waits, `${ID}-1-idling`).description).toBe('PRN-001 is idling');
    expect(waitConfig(waits, `${ID}-1-idling`).metadata).not.toHaveProperty('filament');
    expect(waitConfig(waits, `${ID}-1-idling`).metadata).toMatchObject({ fleetId: 'printer', lineId: 'printer' });
    expect(parked.metadata).not.toHaveProperty('watch');
    expect(parked).not.toHaveProperty('envelope');
  });
});
