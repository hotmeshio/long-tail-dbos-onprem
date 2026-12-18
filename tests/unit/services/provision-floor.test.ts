import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import type { MachineRequest } from '../../../src/floor/machine-request';
import { tutorialMachines } from '../../../src/floor/tutorial-floor';
import { FLEET, FLOOR, type FloorName } from '../../../src/modules/constants';
import { floorMachines, provisionFloor } from '../../../src/services/provision-floor';

const machine = (machineId: string): MachineRequest => ({ fleetId: FLEET.GANTRY, machineId });

describe('floorMachines', () => {
  it('lists the machines of the tutorial floor', () => {
    expect(floorMachines(FLOOR.TUTORIAL)).toBe(tutorialMachines);
  });

  it('lists the machines a floor file declares', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'floor-')), 'floor.json');
    writeFileSync(path, JSON.stringify({ machines: [{ ...machine('gantry-01'), line: 'cell-0' }] }));
    expect(floorMachines(FLOOR.FILE, path)).toEqual([{ fleetId: FLEET.GANTRY, machineId: 'gantry-01', line: 'cell-0' }]);
  });

  it('throws for a floor it does not know, or a file floor with no file', () => {
    expect(() => floorMachines('attic' as FloorName)).toThrow('no floor is named "attic"');
    expect(() => floorMachines(FLOOR.FILE)).toThrow('SITE_FLOOR=file needs SITE_FLOOR_FILE');
  });
});

describe('provisionFloor', () => {
  it('provisions each machine and names them in order', async () => {
    const run = vi.fn(async (request: MachineRequest) => ({ machineId: request.machineId }));
    expect(await provisionFloor([machine('a'), machine('b')], run)).toEqual(['a', 'b']);
    expect(run.mock.calls.map(([request]) => request.machineId)).toEqual(['a', 'b']);
  });

  it('starts a machine only after the one before it is on the floor', async () => {
    const events: string[] = [];
    const run = async (request: MachineRequest) => {
      events.push(`start ${request.machineId}`);
      await Promise.resolve();
      events.push(`done ${request.machineId}`);
      return { machineId: request.machineId };
    };
    await provisionFloor([machine('a'), machine('b')], run);
    expect(events).toEqual(['start a', 'done a', 'start b', 'done b']);
  });

  it('provisions nothing for an empty floor', async () => {
    const run = vi.fn();
    expect(await provisionFloor([], run)).toEqual([]);
    expect(run).not.toHaveBeenCalled();
  });

  it('stops at the first machine that fails', async () => {
    const run = vi.fn(async (request: MachineRequest) => {
      if (request.machineId === 'b') throw new Error('registry is closed');
      return { machineId: request.machineId };
    });
    await expect(provisionFloor([machine('a'), machine('b'), machine('c')], run)).rejects.toThrow('registry is closed');
    expect(run).toHaveBeenCalledTimes(2);
  });
});
