import type { BrokerContext } from '@hotmeshio/long-tail';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { configureIntake, pullOrders } from '../../../../src/brokers/cloud-intake/pull-orders';
import { LOG_EVENTS } from '../../../../src/modules/constants';
import type { IntakeOptions, IntakePass } from '../../../../src/brokers/cloud-intake/run-intake';
import { apiError } from '../../../helpers/api-error-fixture';
import { spyOnLog } from '../../../helpers/log-spy';

const { runIntakeOnce } = vi.hoisted(() => ({ runIntakeOnce: vi.fn() }));
vi.mock('../../../../src/brokers/cloud-intake/run-intake', () => ({ runIntakeOnce }));

const BATCH = 5;
const options = { role: 'production', batch: BATCH } as IntakeOptions;
const pass = (claimed: number, started: string[] = [], skipped: string[] = []): IntakePass => ({ claimed, started, skipped });

/** One pass under its own abort signal. The module keeps its options, so the unconfigured test runs first. */
function loadBroker(configured = true) {
  if (configured) configureIntake(options);
  const controller = new AbortController();
  const run = () => pullOrders({ signal: controller.signal } as BrokerContext);
  return { run, controller };
}

beforeEach(() => {
  runIntakeOnce.mockReset();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('pullOrders', () => {
  it('claims nothing until intake is configured', async () => {
    const { run } = loadBroker(false);
    expect(await run()).toEqual({ counts: { claimed: 0 } });
    expect(runIntakeOnce).not.toHaveBeenCalled();
  });

  it('claims nothing once the pass is aborted', async () => {
    const { run, controller } = loadBroker();
    controller.abort();
    expect(await run()).toEqual({ counts: { claimed: 0 } });
    expect(runIntakeOnce).not.toHaveBeenCalled();
  });

  it('runs one intake pass with the configured options and counts it', async () => {
    runIntakeOnce.mockResolvedValue(pass(2, ['esc-1', 'esc-2'], ['esc-3']));
    const { run } = loadBroker();
    expect(await run()).toEqual({ again: false, counts: { claimed: 2, started: 2, skipped: 1 } });
    expect(runIntakeOnce).toHaveBeenCalledWith(options);
  });

  it('asks for another pass after a full batch', async () => {
    runIntakeOnce.mockResolvedValue(pass(BATCH));
    const { run } = loadBroker();
    expect((await run())?.again).toBe(true);
  });

  it.each([undefined, 500, 503])('logs an unreachable cloud for status %s and counts it', async (status) => {
    const log = spyOnLog();
    const err = apiError(status);
    runIntakeOnce.mockRejectedValue(err);
    const { run } = loadBroker();
    expect(await run()).toEqual({ counts: { claimed: 0, unreachable: 1 } });
    expect(log.contexts(LOG_EVENTS.INTAKE_CLOUD_UNREACHABLE)).toEqual([{ error: err.message }]);
  });

  it('logs a refused request as a failed pass', async () => {
    const log = spyOnLog();
    runIntakeOnce.mockRejectedValue(apiError(403));
    const { run } = loadBroker();
    expect(await run()).toEqual({ counts: { claimed: 0, unreachable: 0 } });
    expect(log.events()).toEqual([LOG_EVENTS.INTAKE_FAILED]);
  });

  it('logs an error of another kind, or a thrown value, as a failed pass', async () => {
    const log = spyOnLog();
    runIntakeOnce.mockRejectedValueOnce(new Error('disk full')).mockRejectedValueOnce('stopped');
    const { run } = loadBroker();
    await run();
    await run();
    expect(log.contexts(LOG_EVENTS.INTAKE_FAILED)).toEqual([{ error: 'disk full' }, { error: 'stopped' }]);
  });
});
