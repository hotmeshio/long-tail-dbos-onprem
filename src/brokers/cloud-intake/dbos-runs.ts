import { DBOS } from '@dbos-inc/dbos-sdk';

import type { SalesOrderInput } from '../../types/manufacturing';

/** The site's record of which cloud sales orders it has started work on. */
export interface ManufacturingRuns {
  has(escalationId: string): Promise<boolean>;
  start(input: SalesOrderInput): Promise<void>;
}

/** Runs kept by DBOS: the workflow id is the cloud escalation id, so a sales order starts once. */
export function dbosRuns<R>(workflow: (input: SalesOrderInput) => Promise<R>): ManufacturingRuns {
  return {
    async has(escalationId) {
      return (await DBOS.getWorkflowStatus(escalationId)) !== null;
    },
    async start(input) {
      await DBOS.startWorkflow(workflow, { workflowID: input.escalationId })(input);
    },
  };
}
