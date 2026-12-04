import { resolve } from 'node:path';

import { Machines } from '@hotmeshio/long-tail';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ requestApi: vi.fn() }));
vi.mock('../../../src/lib/api-request', () => ({ requestApi: h.requestApi }));

import { addMachine, machineLike } from '../../../src/services/onboard';

const p1s01 = Machines.loadFleet(resolve(__dirname, '../../../lines/print-line.json')).machines[0];
const target = { siteId: 'site-1', fleetId: 'print-1', machineId: 'p1s-04', address: 'PRN-004', attributes: { bay: 4 } };

beforeEach(() => {
  h.requestApi.mockReset();
});

describe('machineLike', () => {
  it('copies the process and recipes, takes the new id and address, and merges attributes', () => {
    expect(machineLike(p1s01, target)).toEqual({
      ...p1s01, machineId: 'p1s-04', description: 'Bambu printer p1s-04', address: 'PRN-004', attributes: { ...p1s01.attributes, bay: 4 },
    });
  });

  it('leaves the address off when none is given', () => {
    expect(machineLike(p1s01, { ...target, address: undefined, attributes: undefined })).not.toHaveProperty('address');
  });
});

describe('addMachine', () => {
  it('puts the new machine in the fleet', async () => {
    h.requestApi.mockResolvedValueOnce({ machines: [{ machineId: 'p1s-01', process: 'print', definition: p1s01 }] }).mockResolvedValueOnce({});
    await addMachine('http://site', 'tok', target, 'print');
    expect(h.requestApi.mock.calls[0][1].path).toBe('/api/machines/machines?site=site-1&fleet=print-1&sort=fleet&process=print');
    expect(h.requestApi.mock.calls[1][1]).toEqual(expect.objectContaining({
      method: 'PUT', path: '/api/machines/lines/site-1/print-1/machines/p1s-04', token: 'tok', body: { machine: expect.objectContaining({ machineId: 'p1s-04' }) },
    }));
  });

  it('throws when the machine is already in the fleet', async () => {
    h.requestApi.mockResolvedValueOnce({ machines: [{ machineId: 'p1s-04', process: 'print', definition: p1s01 }] });
    await expect(addMachine('http://site', 'tok', target)).rejects.toThrow('p1s-04 is already in print-1');
  });

  it('throws when the fleet has no machine to copy', async () => {
    h.requestApi.mockResolvedValueOnce({ machines: [] });
    await expect(addMachine('http://site', 'tok', target, 'weld')).rejects.toThrow('no machine in site-1/print-1 with process weld to copy');
    expect(h.requestApi).toHaveBeenCalledTimes(1);
  });
});
