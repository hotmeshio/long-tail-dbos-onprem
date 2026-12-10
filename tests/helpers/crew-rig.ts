import type { BrokerRow } from '../../src/brokers/rows';
import { ROLE } from '../../src/modules/constants';
import type { TrialProgram } from '../../src/trials';
import { fakeBrokerContext, page } from './fake-broker-context';

export const NOW = Date.parse('2026-12-10T12:10:00Z');
/** Created long enough ago for the crew to act. */
export const RIPE = '2026-12-10T12:00:00Z';
/** Created a moment ago: the crew waits. */
export const FRESH = '2026-12-10T12:09:59Z';

/** A trial's row, holding its program as the data its wait opened with. */
export const trialRow = (program: TrialProgram): BrokerRow => ({
  id: `trial-${program.salesOrderId}`, role: ROLE.TRIALS, metadata: { salesOrderId: program.salesOrderId },
  escalation_payload: JSON.stringify({ program }),
});

/** A broker context whose searches answer from the rows given, by role and facets. */
export function crewContext(rows: BrokerRow[]) {
  const rig = fakeBrokerContext();
  rig.escalations.searchByFacets.mockImplementation(async (query: Record<string, any>) => page(rows.filter((row) => (
    row.role === query.role
    && Object.entries(query.facets ?? {}).every(([key, value]) => row.metadata?.[key] === value)
  ))));
  return rig;
}
