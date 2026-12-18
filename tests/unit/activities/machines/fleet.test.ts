import { beforeEach, describe, expect, it, vi } from 'vitest';

const { machineOf, requestApi } = vi.hoisted(() => ({ machineOf: vi.fn(), requestApi: vi.fn() }));
vi.mock('@hotmeshio/long-tail', () => ({ Machines: { machineOf } }));
vi.mock('../../../../src/lib/floor-client', () => ({ signIn: vi.fn(async () => 'token') }));
vi.mock('../../../../src/lib/logger', () => ({ log: vi.fn() }));
vi.mock('../../../../src/modules/config', () => ({
  loadConfig: () => ({ siteId: 'site-1', port: 3000, admin: { user: 'admin', password: 'pw' }, print: { timeout: '4h' }, gantry: { moveTimeout: '10m' } }),
}));
vi.mock('../../../../src/lib/api-request', async (io) => ({ ...(await io<typeof import('../../../../src/lib/api-request')>()), requestApi }));

import { addMachine, changeMachine, readMachine, upgradeDefinition } from '../../../../src/activities/machines/fleet';
import { ApiRequestError } from '../../../../src/lib/api-request';

// A machine's facts in the registry: added once, read back as stored, and
// changed in place, a refusal from the fleet's rules returned with its reason.

const STORED = { machineId: 'p1s-03', address: 'PRN-003', process: 'print', line: 'line-02', attributes: { position: 1, cell: 'addon' } };
const refused = (status: number, error: string) => new ApiRequestError('refused', { status, body: { error }, context: { url: 'u', method: 'PATCH', timeoutMs: 1 } });

beforeEach(() => {
  machineOf.mockReset();
  requestApi.mockReset();
});

describe('a machine in the registry', () => {
  it('is read as the registry holds it', async () => {
    machineOf.mockResolvedValue({ machine: STORED });
    expect(await readMachine('printer', 'p1s-03')).toEqual(STORED);
    expect(machineOf).toHaveBeenCalledWith('site-1', 'printer', 'p1s-03');
    machineOf.mockResolvedValue(null);
    expect(await readMachine('printer', 'nope')).toBeNull();
  });

  it('is added once; one already there is returned with the registry\'s facts, not the request\'s', async () => {
    machineOf.mockResolvedValue({ machine: STORED });
    const out = await addMachine('printer', { ...STORED, line: 'line-01', attributes: { position: 3 } } as never);
    expect(out).toMatchObject({ line: 'line-02', attributes: { position: 1, cell: 'addon' }, serialNumber: 'PRN-003' });
    expect(requestApi).not.toHaveBeenCalled();
  });

  it('keeps its facts but is brought up to the contract the code declares: no ready pacing, and a station\'s reject area', async () => {
    const gantry = { machineId: 'gantry-01', process: 'move', paceBy: 'ready', attributes: { plateType: 'textured-pei', cell: 'print' } };
    expect(upgradeDefinition(gantry as never, { machineId: 'gantry-01', attributes: { plateType: 'smooth' } } as never))
      .toEqual({ machineId: 'gantry-01', process: 'move', attributes: { plateType: 'textured-pei', cell: 'print' } });
    const inspect = { machineId: 'inspect-01', attributes: { cell: 'finish' } };
    expect(upgradeDefinition(inspect as never, { machineId: 'inspect-01', attributes: { rejectArea: true } } as never)?.attributes).toEqual({ cell: 'finish', rejectArea: true });
    expect(upgradeDefinition(STORED as never, STORED as never)).toBeNull();
  });

  it('writes the upgraded definition back to the registry', async () => {
    machineOf.mockResolvedValue({ machine: { machineId: 'gantry-01', process: 'move', paceBy: 'ready', attributes: {} } });
    await addMachine('gantry', { machineId: 'gantry-01', process: 'move', attributes: {} } as never);
    expect(requestApi).toHaveBeenCalledWith('http://127.0.0.1:3000', expect.objectContaining({ method: 'PUT', body: { machine: { machineId: 'gantry-01', process: 'move', attributes: {} } } }));
  });

  it('is changed in place, and the change answers with the machine as stored', async () => {
    requestApi.mockResolvedValue({ machine: STORED, version: 4, changed: true });
    const change = { line: 'line-02', attributes: { set: { position: 1 } } };
    expect(await changeMachine('printer', 'p1s-03', change)).toEqual({ ok: true, machine: STORED });
    expect(requestApi).toHaveBeenCalledWith('http://127.0.0.1:3000', expect.objectContaining({ method: 'PATCH', path: '/api/machines/lines/site-1/printer/machines/p1s-03', body: { change } }));
  });

  it('returns the fleet\'s reason for a refused change, and throws anything else', async () => {
    requestApi.mockRejectedValueOnce(refused(422, 'p1s-03 and p1s-01 share line=line-02, position=1'));
    expect(await changeMachine('printer', 'p1s-03', { line: 'line-02' })).toEqual({ ok: false, refusal: 'p1s-03 and p1s-01 share line=line-02, position=1' });
    requestApi.mockRejectedValueOnce(refused(500, 'boom'));
    await expect(changeMachine('printer', 'p1s-03', { line: 'line-02' })).rejects.toBeInstanceOf(ApiRequestError);
  });
});
