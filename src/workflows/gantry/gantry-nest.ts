import { DBOS } from '@dbos-inc/dbos-sdk';

import * as gantryActivities from '../../activities/gantry';
import type { StationMessage } from '../../floor/plate-request';
import { proxySteps } from '../../lib/durable';
import { WORKFLOW } from '../../modules/constants';

const { exitFromNest, nestFromUnload, settleReported } = proxySteps(gantryActivities);

type Input = StationMessage | { data: StationMessage };
const messageOf = (input: Input): StationMessage => ('data' in input ? input.data : input);

/** The gantry took a printed plate off a printer: it joins the site's record of the nest. */
export async function gantryUnload(input: Input): Promise<{ kept: boolean }> {
  return { kept: Boolean(await nestFromUnload(messageOf(input))) };
}

/** The gantry set a plate on the outfeed: it leaves the site's record of the nest, and its harvest is done. */
export async function gantryExit(input: Input): Promise<{ released: boolean; harvested: boolean }> {
  return exitFromNest(messageOf(input));
}

/** The gantry said, unasked, what it holds: the site's record is reconciled with it. */
export async function gantryState(input: Input): Promise<{ restored: number | null; held: number | null }> {
  const settled = await settleReported(messageOf(input));
  return { restored: settled.restore?.length ?? null, held: settled.replace?.length ?? null };
}

export const gantryUnloadWorkflow = DBOS.registerWorkflow(gantryUnload, { name: WORKFLOW.GANTRY_UNLOAD });
export const gantryExitWorkflow = DBOS.registerWorkflow(gantryExit, { name: WORKFLOW.GANTRY_EXIT });
export const gantryStateWorkflow = DBOS.registerWorkflow(gantryState, { name: WORKFLOW.GANTRY_STATE });
