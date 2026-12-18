import { DBOS } from '@dbos-inc/dbos-sdk';

import * as glueActivities from '../../activities/materials/glue';
import { linerOf, type Liner, type LinerRequest } from '../../activities/materials/glue';
import { proxySteps } from '../../lib/durable';
import { WORKFLOW } from '../../modules/constants';

const { registerLiner: storeLiner } = proxySteps(glueActivities);

/**
 * The glue prep station registers a liner of mixed glue: its batch, the lots
 * of the parts mixed into it, and when it was mixed. A station later scans the
 * liner into a bay, and the site answers from this registration.
 */
export async function registerLiner(input: LinerRequest | { data: LinerRequest }): Promise<Liner> {
  const request = 'data' in input ? input.data : input;
  // A request that names no liner or batch fails here, not after the step's retries
  linerOf(request);
  return storeLiner(request);
}

export const registerLinerWorkflow = DBOS.registerWorkflow(registerLiner, { name: WORKFLOW.REGISTER_LINER });
