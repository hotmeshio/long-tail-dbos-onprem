import { DBOS } from '@dbos-inc/dbos-sdk';

import * as plateActivities from '../activities/plates';
import type { StationMessage } from '../activities/plates';
import { proxySteps } from '../lib/durable';
import { WORKFLOW } from '../modules/constants';

const { closePlate } = proxySteps(plateActivities);

/** A station reported the end of its work on a plate. */
export async function plateOut(input: StationMessage | { data: StationMessage }): Promise<{ needId: string | null; outcome: string }> {
  return closePlate('data' in input ? input.data : input);
}

export const plateOutWorkflow = DBOS.registerWorkflow(plateOut, { name: WORKFLOW.PLATE_OUT });
