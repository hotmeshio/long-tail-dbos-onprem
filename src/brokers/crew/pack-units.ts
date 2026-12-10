import type { BrokerContext, BrokerPass } from '@hotmeshio/long-tail';

import { log } from '../../lib/logger';
import { ESCALATION_SUBTYPE, LOG_EVENTS, OUTCOME, ROLE } from '../../modules/constants';
import { AREA, PACK_RETURN, strikes, type PackReason } from '../../trials';
import { rowsOf } from '../rows';
import { crewTrials, isRipe, openRows, text } from './trials';

/** The packaging, bag and trial queues the packing crew reads and writes. */
export const PACKING_ROLES = [ROLE.PACKAGING, ROLE.COLLATING, ROLE.TRIALS];

const CREW_NOTE = 'trial crew';

/** Which visit to final inspection this is for the unit's print: 1 the first time. */
async function visitOf(lt: BrokerContext['lt'], unitId: string, attempt: number): Promise<number> {
  return rowsOf(await lt.escalations.searchByFacets({ role: ROLE.PACKAGING, facets: { unitId, attempt }, limit: 20 })).length;
}

/**
 * Stand in for the packer on a trial's units. Each unit that has waited the
 * crew's time is scanned into its bag, as the unit scan and the bag scan do,
 * or rejected with the reason its trial programs and the step that reason
 * suggests. Units of other sales orders wait for a person.
 */
export function packUnits(settings: { now?: () => number } = {}) {
  const now = settings.now ?? Date.now;
  return async ({ lt, signal }: BrokerContext): Promise<BrokerPass> => {
    const trials = await crewTrials(lt);
    if (!trials.bySalesOrder.size) return { counts: { trials: 0 } };
    let packed = 0;
    let rejected = 0;
    for (const row of await openRows(lt, ROLE.PACKAGING)) {
      if (signal.aborted) break;
      const md = row.metadata ?? {};
      const salesOrderId = text(md.salesOrderId);
      const unitId = text(md.unitId);
      const program = salesOrderId ? trials.bySalesOrder.get(salesOrderId) : undefined;
      if (!program || !unitId || !isRipe(row, program, now())) continue;
      const attempt = typeof md.attempt === 'number' ? md.attempt : 1;
      const reason = strikes(program, AREA.PACKAGING, { unitId, attempt, visit: await visitOf(lt, unitId, attempt) }) as PackReason | null;
      const result = reason
        ? await lt.escalations.resolve({ id: row.id, resolverPayload: { outcome: OUTCOME.REJECTED, reason, returnTo: PACK_RETURN[reason], note: CREW_NOTE } })
        : await lt.escalations.accumulateByMetadata({
          key: 'salesOrderId', value: salesOrderId!, restrictRoles: [ROLE.COLLATING], container: { subtypes: [ESCALATION_SUBTYPE.COLLATING] },
          itemKey: unitId, reciprocal: { id: row.id },
        });
      if (result.status >= 400) {
        log(LOG_EVENTS.CREW_FAILED, { crew: 'packing', unitId, error: result.error ?? result.status });
        continue;
      }
      log(LOG_EVENTS.CREW_ACTED, { crew: 'packing', trialId: program.trialId, unitId, ...(reason ? { rejected: reason } : { packed: salesOrderId }) });
      if (reason) rejected += 1;
      else packed += 1;
    }
    return { counts: { trials: trials.bySalesOrder.size, packed, rejected } };
  };
}
