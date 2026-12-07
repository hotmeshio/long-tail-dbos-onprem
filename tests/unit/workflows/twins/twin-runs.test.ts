import { DBOS } from '@dbos-inc/dbos-sdk';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

vi.mock('@dbos-inc/dbos-sdk', () => ({
  DBOS: { getWorkflowStatus: vi.fn(), listWorkflows: vi.fn() },
  StatusString: { PENDING: 'PENDING', ENQUEUED: 'ENQUEUED', DELAYED: 'DELAYED', SUSPENDED: 'SUSPENDED' },
}));

import { generationOf, readTwinSeat, twinSeat } from '../../../../src/workflows/twins/twin-runs';

const getWorkflowStatus = DBOS.getWorkflowStatus as unknown as Mock;
const listWorkflows = DBOS.listWorkflows as unknown as Mock;
const run = (workflowID: string, status: string) => ({ workflowID, status });

describe('generationOf', () => {
  it('reads the generation a run id names', () => {
    expect(generationOf('p1s-03', 'twin-p1s-03')).toBe(0);
    expect(generationOf('p1s-03', 'twin-p1s-03-g4')).toBe(4);
    expect(generationOf('p1s-03', 'twin-p1s-03-g12')).toBe(12);
  });

  it('reads null for the run of another machine', () => {
    expect(generationOf('p1s-0', 'twin-p1s-03')).toBeNull();
    expect(generationOf('p1s-03', 'twin-p1s-03-gantry')).toBeNull();
    expect(generationOf('p1s-03', 'twin-p1s-03-g0')).toBeNull();
    expect(generationOf('p1s-03', 'twin-p1s-031-g2')).toBeNull();
  });
});

describe('twinSeat', () => {
  it('starts generation 0 for a machine with no twin', () => {
    expect(twinSeat('p1s-03', [])).toEqual({ workflowID: 'twin-p1s-03', generation: 0, running: false });
  });

  it('keeps the twin that is running', () => {
    expect(twinSeat('p1s-03', [run('twin-p1s-03', 'PENDING')])).toEqual({ workflowID: 'twin-p1s-03', generation: 0, running: true });
    const carried = [run('twin-p1s-03', 'SUCCESS'), run('twin-p1s-03-g2', 'PENDING'), run('twin-p1s-03-g1', 'SUCCESS')];
    expect(twinSeat('p1s-03', carried)).toEqual({ workflowID: 'twin-p1s-03-g2', generation: 2, running: true });
  });

  it.each(['ENQUEUED', 'DELAYED', 'SUSPENDED'])('counts a %s twin as running', (status) => {
    expect(twinSeat('p1s-03', [run('twin-p1s-03', status)]).running).toBe(true);
  });

  it.each(['SUCCESS', 'ERROR', 'CANCELLED', 'MAX_RECOVERY_ATTEMPTS_EXCEEDED'])('starts the next generation after a %s twin', (status) => {
    expect(twinSeat('p1s-03', [run('twin-p1s-03', 'SUCCESS'), run('twin-p1s-03-g1', status)]))
      .toEqual({ workflowID: 'twin-p1s-03-g2', generation: 2, running: false });
  });

  it('leaves out the runs of other machines', () => {
    expect(twinSeat('p1s-0', [run('twin-p1s-03', 'PENDING')])).toEqual({ workflowID: 'twin-p1s-0', generation: 0, running: false });
  });
});

describe('readTwinSeat', () => {
  beforeEach(() => {
    getWorkflowStatus.mockReset();
    listWorkflows.mockReset();
    getWorkflowStatus.mockResolvedValue(null);
    listWorkflows.mockResolvedValue([]);
  });

  it('reads the first run by id and the newest later runs by prefix', async () => {
    await readTwinSeat('p1s-03');
    expect(getWorkflowStatus).toHaveBeenCalledWith('twin-p1s-03');
    expect(listWorkflows).toHaveBeenCalledWith({
      workflow_id_prefix: 'twin-p1s-03-g', sortDesc: true, limit: 5, loadInput: false, loadOutput: false,
    });
  });

  it('names generation 0 for a machine DBOS has never run', async () => {
    expect(await readTwinSeat('p1s-03')).toEqual({ workflowID: 'twin-p1s-03', generation: 0, running: false });
  });

  it('names the seat after a stopped twin', async () => {
    getWorkflowStatus.mockResolvedValue(run('twin-p1s-03', 'SUCCESS'));
    listWorkflows.mockResolvedValue([run('twin-p1s-03-g3', 'SUCCESS'), run('twin-p1s-03-g2', 'SUCCESS')]);
    expect(await readTwinSeat('p1s-03')).toEqual({ workflowID: 'twin-p1s-03-g4', generation: 4, running: false });
  });

  it('throws when DBOS cannot be read', async () => {
    listWorkflows.mockRejectedValue(new Error('system database down'));
    await expect(readTwinSeat('p1s-03')).rejects.toThrow('system database down');
  });
});
