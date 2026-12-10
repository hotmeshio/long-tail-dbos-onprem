import { createClient } from '@hotmeshio/long-tail';

import { workflowBotId } from '../../config/workflow-bot';
import { trialKey } from '../../modules/constants';
import type { ManufacturingOutcome } from '../../types/manufacturing';

const NOT_FOUND = 404;
const CONFLICT = 409;

/** Resolve the trial's row with the sales order's outcome. False while the row is not open yet. */
export async function reportTrial(salesOrderId: string, outcome: ManufacturingOutcome): Promise<boolean> {
  const lt = createClient({ auth: { userId: await workflowBotId() } });
  const result = await lt.escalations.resolveBySignalKey({ signalKey: trialKey(salesOrderId), resolverPayload: outcome });
  if (result.status < 400 || result.status === CONFLICT) return true;
  if (result.status === NOT_FOUND) return false;
  throw new Error(`report trial ${salesOrderId}: ${result.error ?? result.status}`);
}
