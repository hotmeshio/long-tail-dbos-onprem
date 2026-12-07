import { AsyncLocalStorage } from 'node:async_hooks';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ESCALATION_STATUS, LOG_EVENTS, TWIN_RESTART_SKIP, type LogEvent } from '../../../../src/modules/constants';

const { log, registerWorkflow, startWorkflow, startTwin, listed, bulkCancel, readTwinSeat, Cancelled } = vi.hoisted(() => {
  const startTwin = vi.fn();
  return {
    log: vi.fn(),
    registerWorkflow: vi.fn((fn: unknown) => fn),
    startWorkflow: vi.fn(() => startTwin),
    startTwin,
    listed: vi.fn(),
    bulkCancel: vi.fn(),
    readTwinSeat: vi.fn(),
    Cancelled: class DBOSWorkflowCancelledError extends Error {},
  };
});
vi.mock('@dbos-inc/dbos-sdk', () => ({
  DBOS: { registerWorkflow, startWorkflow, workflowID: 'twin-p1s-03-g2' },
  Error: { DBOSWorkflowCancelledError: Cancelled },
}));
vi.mock('@hotmeshio/long-tail', () => ({ api: { escalations: { getEscalationsByWorkflowId: listed, bulkCancel } } }));
vi.mock('../../../../src/config/workflow-bot', () => ({ workflowBotId: vi.fn(async () => 'bot-1') }));
vi.mock('../../../../src/lib/logger', () => ({ log }));
vi.mock('../../../../src/workflows/twins/twin-runs', () => ({ readTwinSeat }));

const logged = {
  contexts: (event: LogEvent) => log.mock.calls.filter(([name]) => name === event).map(([, context]) => context),
  events: () => log.mock.calls.map(([name]) => name),
};

const FAILED = 'twin-p1s-03-g2';
const NEXT = { workflowID: 'twin-p1s-03-g3', generation: 3, running: false };
const HELD = { workflowID: FAILED, generation: 2, running: true };
const rows = (...statuses: string[]) => ({ status: 200, data: { escalations: statuses.map((status, n) => ({ id: `row-${n}`, status })) } });

type Restart = typeof import('../../../../src/workflows/twins/twin-restart');
let restart: Restart;

/** Run the restart a failure scheduled through to its end. */
const settle = () => vi.runAllTimersAsync();

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  vi.clearAllMocks();
  listed.mockResolvedValue(rows());
  bulkCancel.mockResolvedValue({ status: 200, data: {} });
  readTwinSeat.mockResolvedValue(NEXT);
  restart = await import('../../../../src/workflows/twins/twin-restart.js');
});

afterEach(() => {
  vi.useRealTimers();
});

describe('restartTwin', () => {
  it('starts the next generation once the failed run has left the seat', async () => {
    readTwinSeat.mockResolvedValueOnce(HELD).mockResolvedValueOnce(NEXT);
    const start = vi.fn();
    const done = restart.restartTwin('p1s-03', FAILED, start);
    await settle();
    await done;
    expect(readTwinSeat).toHaveBeenCalledTimes(2);
    expect(start).toHaveBeenCalledWith('twin-p1s-03-g3', 3);
    expect(logged.contexts(LOG_EVENTS.TWIN_RESTARTED)).toEqual([{ machineId: 'p1s-03', failed: FAILED, twin: 'twin-p1s-03-g3', cancelled: 0 }]);
  });

  it('cancels the pending escalations the failed run left open, as the workflow bot', async () => {
    listed.mockResolvedValue(rows(ESCALATION_STATUS.PENDING, ESCALATION_STATUS.RESOLVED, ESCALATION_STATUS.PENDING));
    const done = restart.restartTwin('p1s-03', FAILED, vi.fn());
    await settle();
    await done;
    expect(listed).toHaveBeenCalledWith({ workflowId: FAILED });
    expect(bulkCancel).toHaveBeenCalledWith({ ids: ['row-0', 'row-2'] }, { userId: 'bot-1' });
    expect(logged.contexts(LOG_EVENTS.TWIN_RESTARTED)[0]).toMatchObject({ cancelled: 2 });
  });

  it('keeps the twin another start already seated', async () => {
    readTwinSeat.mockResolvedValue({ ...NEXT, running: true });
    const start = vi.fn();
    const done = restart.restartTwin('p1s-03', FAILED, start);
    await settle();
    await done;
    expect(start).not.toHaveBeenCalled();
    expect(listed).toHaveBeenCalledWith({ workflowId: FAILED });
  });

  it('leaves the machine down while the failed run still holds the seat', async () => {
    readTwinSeat.mockResolvedValue(HELD);
    const start = vi.fn();
    const done = restart.restartTwin('p1s-03', FAILED, start);
    await settle();
    await done;
    expect(readTwinSeat).toHaveBeenCalledTimes(5);
    expect(start).not.toHaveBeenCalled();
    expect(logged.contexts(LOG_EVENTS.TWIN_RESTART_SKIPPED)).toEqual([{ machineId: 'p1s-03', failed: FAILED, reason: TWIN_RESTART_SKIP.STILL_RUNNING }]);
  });

  it('leaves a machine down when its twin fails again within the spacing, and restarts it after', async () => {
    const start = vi.fn();
    const first = restart.restartTwin('p1s-03', FAILED, start);
    await settle();
    await first;
    await restart.restartTwin('p1s-03', 'twin-p1s-03-g3', start);
    expect(start).toHaveBeenCalledTimes(1);
    expect(logged.contexts(LOG_EVENTS.TWIN_RESTART_SKIPPED)).toEqual([{ machineId: 'p1s-03', failed: 'twin-p1s-03-g3', reason: TWIN_RESTART_SKIP.FAILED_AGAIN }]);

    const other = restart.restartTwin('gantry-01', 'twin-gantry-01', start);
    await settle();
    await other;
    expect(start).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(5 * 60_000);
    const later = restart.restartTwin('p1s-03', 'twin-p1s-03-g3', start);
    await settle();
    await later;
    expect(start).toHaveBeenCalledTimes(3);
  });

  it('logs a restart that could not finish and starts nothing', async () => {
    listed.mockResolvedValue({ status: 500, error: 'db down' });
    const start = vi.fn();
    const done = restart.restartTwin('p1s-03', FAILED, start);
    await settle();
    await done;
    expect(start).not.toHaveBeenCalled();
    expect(logged.contexts(LOG_EVENTS.TWIN_RESTART_FAILED)).toEqual([{ machineId: 'p1s-03', failed: FAILED, error: 'read escalations: db down' }]);
  });
});

describe('registerTwin', () => {
  const INPUT = { machineId: 'p1s-03', generation: 2, position: 3, state: 'printing', orderId: 'A-1' };
  const CARRIED = ['state', 'orderId'] as const;
  type Input = typeof INPUT;

  it('registers the twin under its name and returns what a run returns', async () => {
    const twin = vi.fn(async (_input: Input) => ({ machineId: 'p1s-03', stopped: true }));
    const workflow = restart.registerTwin(twin, 'printerTwin', CARRIED);
    expect(registerWorkflow).toHaveBeenCalledWith(expect.any(Function), { name: 'printerTwin' });
    expect(await workflow(INPUT)).toEqual({ machineId: 'p1s-03', stopped: true });
    await settle();
    expect(logged.events()).toEqual([]);
  });

  it('rethrows a failure, logs it and starts the next generation from the definition', async () => {
    const workflow = restart.registerTwin(async (_input: Input) => { throw new Error('unexpected step'); }, 'printerTwin', CARRIED);
    await expect(workflow(INPUT)).rejects.toThrow('unexpected step');
    await settle();
    expect(logged.contexts(LOG_EVENTS.TWIN_FAILED)).toEqual([{ machineId: 'p1s-03', twin: FAILED, error: 'unexpected step' }]);
    expect(startWorkflow).toHaveBeenCalledWith(workflow, { workflowID: 'twin-p1s-03-g3' });
    expect(startTwin).toHaveBeenCalledWith({ machineId: 'p1s-03', position: 3, generation: 3 });
  });

  it('restarts in the context of site start, apart from the failed run', async () => {
    const runContext = new AsyncLocalStorage<string>();
    const seen: Array<string | undefined> = [];
    readTwinSeat.mockImplementation(async () => { seen.push(runContext.getStore()); return NEXT; });
    startTwin.mockImplementation(async () => { seen.push(runContext.getStore()); });
    const workflow = restart.registerTwin(async (_input: Input) => { throw new Error('unexpected step'); }, 'printerTwin', CARRIED);
    await expect(runContext.run(FAILED, () => workflow(INPUT))).rejects.toThrow('unexpected step');
    await settle();
    expect(seen).toEqual([undefined, undefined]);
  });

  it('leaves a cancelled twin down', async () => {
    const workflow = restart.registerTwin(async (_input: Input) => { throw new Cancelled('cancelled'); }, 'printerTwin', CARRIED);
    await expect(workflow(INPUT)).rejects.toThrow('cancelled');
    await settle();
    expect(readTwinSeat).not.toHaveBeenCalled();
    expect(logged.events()).toEqual([]);
  });

  it('leaves failed twins down once the site is shutting down', async () => {
    restart.holdTwinRestarts();
    const workflow = restart.registerTwin(async (_input: Input) => { throw new Error('pool closed'); }, 'printerTwin', CARRIED);
    await expect(workflow(INPUT)).rejects.toThrow('pool closed');
    await settle();
    expect(readTwinSeat).not.toHaveBeenCalled();
    expect(startTwin).not.toHaveBeenCalled();
  });
});
