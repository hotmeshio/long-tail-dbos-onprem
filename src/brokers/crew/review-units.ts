import type { BrokerContext, BrokerPass } from '@hotmeshio/long-tail';

import { log } from '../../lib/logger';
import type { LineRoute } from '../../floor/line-route';
import { ROUTE } from '../../knowledge';
import { LOG_EVENTS, ROLE } from '../../modules/constants';
import { nextStepOf } from './decide';
import { crewTrials, isRipe, openRows, text } from './trials';

/** The reviewer and trial queues the reviewing crew reads and writes. */
export const REVIEWING_ROLES = [ROLE.AUTOMATED_REVIEWING, ROLE.TRIALS];

interface Lookup { domain: string; key: string; data?: Partial<LineRoute> }

/** The stations of the route the row's order pinned. */
async function pinnedStations(lt: BrokerContext['lt'], id: string): Promise<string[] | undefined> {
  const result = await lt.escalations.getLookups({ id });
  const lookups = (result.data as { lookups?: Lookup[] } | undefined)?.lookups ?? [];
  return lookups.find((each) => each.domain === ROUTE.domain && each.key === ROUTE.key)?.data?.stations;
}

/**
 * Stand in for the reviewer on a trial's units. Each stopped unit that has
 * waited the crew's time goes where its trial says: a packer's rejection
 * where the packer suggested, a station's stop by the trial's route, anything
 * else to print again.
 */
export function reviewUnits(settings: { now?: () => number } = {}) {
  const now = settings.now ?? Date.now;
  return async ({ lt, signal }: BrokerContext): Promise<BrokerPass> => {
    const trials = await crewTrials(lt);
    if (!trials.bySalesOrder.size) return { counts: { trials: 0 } };
    let decided = 0;
    for (const row of await openRows(lt, ROLE.AUTOMATED_REVIEWING)) {
      if (signal.aborted) break;
      const md = row.metadata ?? {};
      const salesOrderId = text(md.salesOrderId);
      const program = salesOrderId ? trials.bySalesOrder.get(salesOrderId) : undefined;
      if (!program || !isRipe(row, program, now())) continue;
      const stoppedAt = text(md.stoppedAt);
      const next = nextStepOf(program, stoppedAt, text(md.reason), await pinnedStations(lt, row.id));
      const result = await lt.escalations.resolve({ id: row.id, resolverPayload: { next, note: `trial crew: ${stoppedAt ?? 'stopped'} to ${next}` } });
      if (result.status >= 400) {
        log(LOG_EVENTS.CREW_FAILED, { crew: 'reviewing', unitId: md.unitId, error: result.error ?? result.status });
        continue;
      }
      log(LOG_EVENTS.CREW_ACTED, { crew: 'reviewing', trialId: program.trialId, unitId: md.unitId, stoppedAt, next });
      decided += 1;
    }
    return { counts: { trials: trials.bySalesOrder.size, decided } };
  };
}
