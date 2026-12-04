import { beforeEach, describe, expect, it, vi } from 'vitest';

const lt = vi.hoisted(() => ({
  listMachines: vi.fn(), machineHistory: vi.fn(), resolveBySignalKey: vi.fn(), createEscalation: vi.fn(),
}));
vi.mock('@hotmeshio/long-tail', async (io) => {
  const actual = await io<typeof import('@hotmeshio/long-tail')>();
  return {
    ...actual,
    Machines: { ...actual.Machines, listMachines: lt.listMachines, machineHistory: lt.machineHistory },
    api: { ...actual.api, escalations: { ...actual.api.escalations, resolveBySignalKey: lt.resolveBySignalKey, createEscalation: lt.createEscalation } },
  };
});
vi.mock('../../../src/config/workflow-bot', () => ({ workflowBotId: vi.fn(async () => 'bot-1') }));

import { holdPrinter, leastBusy, releaseHold, reservePrinter, tellTwin, twinRow } from '../../../src/activities/cell';
import { ROLE } from '../../../src/modules/constants';

const machine = (machineId: string, patch: Record<string, unknown> = {}) => ({
  siteId: 'site-1', fleetId: 'print-1', machineId, role: ROLE.PRINTER_FLEET, process: 'print', address: `SN-${machineId}`, enabled: true,
  health: { attention: false, working: 0, waiting: 0 }, definition: { machineId, process: 'print', recipes: { 'print-file': ['1'] } }, ...patch,
});
const watch = (subtype: string, metadata: Record<string, unknown>) => ({ id: `w-${subtype}`, type: 'machine-watch', subtype, metadata });
const printer = { siteId: 'site-1', fleetId: 'print-1', machineId: 'p1s-02', role: ROLE.PRINTER_FLEET };

beforeEach(() => {
  for (const fn of Object.values(lt)) fn.mockReset();
});

describe('cell steps', () => {
  it('reads a twin\'s open watch: its state, plate and key', async () => {
    lt.machineHistory.mockResolvedValue({ escalations: [{ id: 'h', type: 'handoff' }, watch('idling', { plateId: 'PL-1', signalKey: 'k1' })] });
    expect(await twinRow(printer)).toEqual({ id: 'w-idling', state: 'idling', plateId: 'PL-1', signalKey: 'k1' });
    expect(lt.machineHistory).toHaveBeenCalledWith('bot-1', expect.objectContaining({ machineId: 'p1s-02', status: 'pending' }));
    lt.machineHistory.mockResolvedValue({ escalations: [] });
    expect(await twinRow(printer)).toBeNull();
  });

  it('reserves an idle printer that holds a plate and has nothing in hand, by ending its twin\'s idling watch', async () => {
    lt.listMachines.mockResolvedValue({ machines: [machine('p1s-01', { health: { attention: false, working: 1, waiting: 0 } }), machine('p1s-02'), machine('p1s-03')] });
    lt.machineHistory.mockResolvedValue({ escalations: [watch('idling', { plateId: 'PL-9', signalKey: 'k2' })] });
    lt.resolveBySignalKey.mockResolvedValue({ status: 200, data: {} });
    expect(await reservePrinter({ siteId: 'site-1', fleetId: 'print-1' }, 'A-1')).toEqual({
      station: { machineId: 'p1s-02', role: ROLE.PRINTER_FLEET, process: 'print', recipeId: 'print-file', recipeVersion: '1' },
      serialNumber: 'SN-p1s-02', plateId: 'PL-9',
    });
    expect(lt.listMachines).toHaveBeenCalledWith(expect.objectContaining({ fleet: 'print-1', state: 'idling' }));
    expect(lt.resolveBySignalKey).toHaveBeenCalledWith({ signalKey: 'k2', resolverPayload: { reserved: 'A-1' } }, { userId: 'bot-1' });
  });

  it('tries the next printer when another order reserved this one first', async () => {
    lt.listMachines.mockResolvedValue({ machines: [machine('p1s-01'), machine('p1s-02')] });
    lt.machineHistory.mockResolvedValue({ escalations: [watch('idling', { plateId: 'PL-9', signalKey: 'k' })] });
    lt.resolveBySignalKey.mockResolvedValueOnce({ status: 409, error: 'not pending' }).mockResolvedValueOnce({ status: 200, data: {} });
    expect((await reservePrinter({ siteId: 'site-1', fleetId: 'print-1' }, 'A-2'))?.station.machineId).toBe('p1s-02');
  });

  it('reserves nothing when no idle printer has a plate', async () => {
    lt.listMachines.mockResolvedValue({ machines: [machine('p1s-02')] });
    lt.machineHistory.mockResolvedValue({ escalations: [watch('idling', { signalKey: 'k' })] });
    expect(await reservePrinter({ siteId: 'site-1', fleetId: 'print-1' }, 'A-3')).toBeNull();
    expect(lt.resolveBySignalKey).not.toHaveBeenCalled();
  });

  it('chooses the station with the least work among those in service', async () => {
    lt.listMachines.mockResolvedValue({ machines: [
      machine('glue-01', { process: 'glue', health: { attention: false, working: 1, waiting: 1 }, definition: { recipes: { 'hinge-bond': ['1'] } } }),
      machine('glue-02', { process: 'glue', health: { attention: false, working: 0, waiting: 1 }, definition: { recipes: { 'hinge-bond': ['1'] } } }),
      machine('glue-03', { process: 'glue', enabled: false, definition: { recipes: { 'hinge-bond': ['1'] } } }),
    ] });
    expect((await leastBusy({ siteId: 'site-1', fleetId: 'finish-1' }, 'glue'))?.machineId).toBe('glue-02');
    lt.listMachines.mockResolvedValue({ machines: [] });
    expect(await leastBusy({ siteId: 'site-1', fleetId: 'finish-1' }, 'glue')).toBeNull();
  });

  it('tells a twin by its key, and throws when Long Tail refuses', async () => {
    lt.resolveBySignalKey.mockResolvedValue({ status: 200, data: {} });
    await tellTwin('k1', { unloaded: true });
    expect(lt.resolveBySignalKey).toHaveBeenCalledWith({ signalKey: 'k1', resolverPayload: { unloaded: true } }, { userId: 'bot-1' });
    lt.resolveBySignalKey.mockResolvedValue({ status: 409, error: 'not pending' });
    await expect(tellTwin('k1', {})).rejects.toThrow('tell twin: not pending');
  });

  it('holds a printer with a machine-hold under a key, and releases it, once each', async () => {
    lt.createEscalation.mockResolvedValue({ status: 201, data: { id: 'h1' } });
    await holdPrinter(printer, 'plate PL-1 waits for the gantry', 'hold-1');
    expect(lt.createEscalation).toHaveBeenCalledWith(expect.objectContaining({ type: 'machine-hold', role: ROLE.PRINTER_FLEET, signal_key: 'hold-1' }), { userId: 'bot-1' });
    lt.createEscalation.mockResolvedValue({ status: 409, error: 'exists' });
    await expect(holdPrinter(printer, 'again', 'hold-1')).resolves.toBeUndefined();
    lt.resolveBySignalKey.mockResolvedValue({ status: 404, error: 'none' });
    await expect(releaseHold('hold-1')).resolves.toBeUndefined();
  });
});
