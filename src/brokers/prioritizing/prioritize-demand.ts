import type { BrokerContext, BrokerPass, LTClient } from '@hotmeshio/long-tail';

import { ESCALATION_STATUS, ESCALATION_TYPE, PRINTER_STATE, RESERVATION_MINUTES, ROLE } from '../../modules/constants';
import { rowsOf, type BrokerRow } from '../rows';
import { demandOf, linesFor, rankDemand, type DemandRow } from './rank-demand';

const PAGE = 50;

type Result = { status: number; data?: unknown; error?: string };

const claimedOf = (result: Result): BrokerRow[] => {
  if (result.status >= 400) throw new Error(`claim printers: ${result.error ?? result.status}`);
  return (result.data as { claimed?: BrokerRow[] } | undefined)?.claimed ?? [];
};

/** Claim the demand's printers on one line, all or none, for the reservation window. */
async function reserve(lt: LTClient, demand: DemandRow, line: string): Promise<BrokerRow[]> {
  const result: Result = await lt.escalations.claimByFacets({
    query: {
      role: ROLE.PRINTER,
      subtypes: [PRINTER_STATE.IDLING],
      status: ESCALATION_STATUS.PENDING,
      facets: { line, model: demand.profile.printerModel, filament: demand.profile.filament, nozzle: demand.profile.nozzle },
    },
    limit: demand.printers,
    durationMinutes: RESERVATION_MINUTES,
    allOrNone: true,
  });
  return claimedOf(result);
}

/** Give the demand its line and printers. A demand that ended meanwhile hands its printers back. */
async function award(lt: LTClient, demand: DemandRow, line: string, claimed: BrokerRow[]): Promise<boolean> {
  const printers = claimed.map((row) => String(row.metadata?.serialNumber ?? ''));
  const result: Result = await lt.escalations.resolve({ id: demand.id, resolverPayload: { line, printers } });
  if (result.status < 400) return true;
  for (const row of claimed) await lt.escalations.release({ id: row.id, quiet: true });
  return false;
}

/** Serve one demand on the first line that has every printer it asks for. */
async function serve(lt: LTClient, demand: DemandRow, lines: string[]): Promise<boolean> {
  for (const line of linesFor(demand, lines)) {
    const claimed = await reserve(lt, demand, line);
    if (claimed.length === demand.printers) return award(lt, demand, line, claimed);
  }
  return false;
}

/**
 * Reserve printers for sales orders and units, most urgent first. A demand is
 * served all or none on one line; one that does not fit now is skipped, so the
 * smaller demand behind it still drains.
 */
export function prioritizeDemand(lines: string[]) {
  return async function prioritize({ lt, signal }: BrokerContext): Promise<BrokerPass> {
    const listed = await lt.escalations.listAvailable({ role: ROLE.PRIORITIZING, type: ESCALATION_TYPE.DEMAND, limit: PAGE });
    const waiting = rankDemand(rowsOf(listed).map(demandOf));
    let reserved = 0;
    for (const demand of waiting) {
      if (signal.aborted) break;
      if (await serve(lt, demand, lines)) reserved++;
    }
    return { again: reserved > 0 && waiting.length >= PAGE, counts: { waiting: waiting.length, reserved } };
  };
}
