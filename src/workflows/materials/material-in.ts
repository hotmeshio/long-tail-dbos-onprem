import { DBOS } from '@dbos-inc/dbos-sdk';

import * as glueActivities from '../../activities/materials/glue';
import type { StationMessage } from '../../floor/plate-request';
import { proxySteps } from '../../lib/durable';
import { WORKFLOW } from '../../modules/constants';

const { answerMaterialRow, removeMaterial } = proxySteps(glueActivities);

type Input = StationMessage | { data: StationMessage };
const messageOf = (input: Input): StationMessage => ('data' in input ? input.data : input);

/** A station scanned a liner into a bay and asks whether to use it: answered from the liner's registration. */
export async function materialIn(input: Input): Promise<Record<string, unknown>> {
  return answerMaterialRow(messageOf(input));
}

/** A station took a liner out of its bay. */
export async function materialOut(input: Input): Promise<{ removed: boolean }> {
  return removeMaterial(messageOf(input));
}

export const materialInWorkflow = DBOS.registerWorkflow(materialIn, { name: WORKFLOW.MATERIAL_IN });
export const materialOutWorkflow = DBOS.registerWorkflow(materialOut, { name: WORKFLOW.MATERIAL_OUT });
