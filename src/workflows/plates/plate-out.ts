import { DBOS } from '@dbos-inc/dbos-sdk';

import * as plateActivities from '../../activities/escalations/plates';
import { stationMessageOf, type PlateRequest, type StationMessage } from '../../floor/plate-request';
import { proxySteps } from '../../lib/durable';
import { WORKFLOW } from '../../modules/constants';

const { closePlate } = proxySteps(plateActivities);

/** A station reported the end of its work on a plate. */
export async function plateOut(input: StationMessage | PlateRequest | { data: StationMessage | PlateRequest }): Promise<{ needId: string | null; outcome: string }> {
  return closePlate(stationMessageOf('data' in input ? input.data : input));
}

export const plateOutWorkflow = DBOS.registerWorkflow(plateOut, { name: WORKFLOW.PLATE_OUT });
