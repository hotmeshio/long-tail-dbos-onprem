import type { BrokerContext, BrokerPass } from '@hotmeshio/long-tail';

import { ApiRequestError } from '../../lib/api-request';
import { log } from '../../lib/logger';
import { LOG_EVENTS } from '../../modules/constants';
import { runIntakeOnce, type IntakeOptions } from './run-intake';

let options: IntakeOptions | undefined;

/** Tell the intake broker which cloud to pull from and how to start an order. */
export function configureIntake(configured: IntakeOptions): void {
  options = configured;
}

/** Claim the cloud orders this site makes and start a run for each. An unreachable cloud is an expected state. */
export async function pullOrders({ signal }: BrokerContext): Promise<BrokerPass> {
  if (!options || signal.aborted) return { counts: { claimed: 0 } };
  try {
    const pass = await runIntakeOnce(options);
    return { again: pass.claimed >= options.batch, counts: { claimed: pass.claimed, started: pass.started.length, skipped: pass.skipped.length } };
  } catch (err) {
    const unreachable = err instanceof ApiRequestError && (err.status === undefined || err.status >= 500);
    log(unreachable ? LOG_EVENTS.INTAKE_CLOUD_UNREACHABLE : LOG_EVENTS.INTAKE_FAILED, { error: err instanceof Error ? err.message : String(err) });
    return { counts: { claimed: 0, unreachable: unreachable ? 1 : 0 } };
  }
}
