import { DBOS } from '@dbos-inc/dbos-sdk';

import * as plateActivities from '../../activities/escalations/plates';
import { stationMessageOf, type PlateRequest, type StationMessage } from '../../floor/plate-request';
import { proxySteps, sleepSeconds } from '../../lib/durable';
import { PLATE_ADMIT_ATTEMPTS, PLATE_ADMIT_WAIT_SECONDS, WORKFLOW } from '../../modules/constants';

const { admitPlate } = proxySteps(plateActivities);

/**
 * A station scanned a plate at its entry and asks what to run on it. The plate
 * can arrive before its order asks for the station. A station in servicing is
 * answered at once with nothing.
 */
export async function plateIn(input: StationMessage | PlateRequest | { data: StationMessage | PlateRequest }): Promise<{ accepted: boolean; needId?: string; held?: boolean }> {
  const message = stationMessageOf('data' in input ? input.data : input);
  for (let attempt = 1; attempt < PLATE_ADMIT_ATTEMPTS; attempt++) {
    const admitted = await admitPlate(message, false);
    if (admitted.accepted || admitted.held) return admitted;
    await sleepSeconds(PLATE_ADMIT_WAIT_SECONDS);
  }
  return admitPlate(message);
}

export const plateInWorkflow = DBOS.registerWorkflow(plateIn, { name: WORKFLOW.PLATE_IN });
