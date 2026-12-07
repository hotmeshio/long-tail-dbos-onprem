import { DBOS } from '@dbos-inc/dbos-sdk';

import * as plateActivities from '../../activities/escalations/plates';
import type { StationMessage } from '../../floor/plate-request';
import { proxySteps } from '../../lib/durable';
import { WORKFLOW } from '../../modules/constants';

const { notePlate } = proxySteps(plateActivities);

/** A station reported progress on a plate it holds: the job's ack or its start. */
export async function plateNote(input: StationMessage | { data: StationMessage }): Promise<{ needId: string | null; noted: boolean }> {
  return notePlate('data' in input ? input.data : input);
}

export const plateNoteWorkflow = DBOS.registerWorkflow(plateNote, { name: WORKFLOW.PLATE_NOTE });
