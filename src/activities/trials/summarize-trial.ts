import { createClient } from '@hotmeshio/long-tail';

import { workflowBotId } from '../../config/workflow-bot';
import { ROLE } from '../../modules/constants';
import { summarize, type TrialProgram, type TrialReport, type TrialRow } from '../../trials';

const PAGE = 200;
/** Every queue a trial's sales order passes through on either line. A facet search reads one role at a time. */
const ORDER_ROLES = [
  ROLE.PRIORITIZING, ROLE.PRINTING, ROLE.MOUNTING, ROLE.EDGING, ROLE.INSPECTING, ROLE.AUTOMATED_REVIEWING, ROLE.PACKAGING, ROLE.COLLATING,
  ROLE.GLUING, ROLE.TRIMMING, ROLE.QUALITY_INSPECTING, ROLE.MANUAL_REVIEWING,
];
/** The printer's queues, which name the unit aboard but not its sales order. */
const MACHINE_ROLES = [ROLE.HARVESTING, ROLE.PRINT_SERVICING];

/** Read every row of the trial's sales order and tell each unit's way through the floor. */
export async function summarizeTrial(program: TrialProgram, shipped: boolean, startedAt: string, notes?: string): Promise<TrialReport> {
  const lt = createClient({ auth: { userId: await workflowBotId() } });
  const rows: TrialRow[] = [];
  const read = async (query: Record<string, unknown> & { role: string }) => {
    const found = await lt.escalations.searchByFacets({ ...query, limit: PAGE });
    if (found.status >= 400) throw new Error(`read the ${query.role} rows of ${program.salesOrderId}: ${found.error ?? found.status}`);
    const data = found.data as TrialRow[] | { escalations?: TrialRow[] } | undefined;
    rows.push(...(Array.isArray(data) ? data : data?.escalations ?? []));
  };
  for (const role of ORDER_ROLES) await read({ role, facets: { salesOrderId: program.salesOrderId } });
  // A manual set's harvest names its sales order; a printer's harvest names the unit aboard.
  await read({ role: ROLE.HARVESTING, facets: { salesOrderId: program.salesOrderId } });
  for (const role of MACHINE_ROLES) await read({ role, anyOf: program.units.map((unitId) => ({ unitId })) });
  const minutes = Number(((Date.now() - Date.parse(startedAt)) / 60_000).toFixed(1));
  return summarize(program, rows, shipped, minutes, notes);
}
