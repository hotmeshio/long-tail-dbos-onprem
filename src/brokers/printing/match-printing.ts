import type { BrokerContext, BrokerPass, LTClient } from '@hotmeshio/long-tail';

import { ESCALATION_STATUS, OUTCOME, PRINTER_STATE, PRINT_CLAIM_MINUTES, RESERVATION_MINUTES, ROLE, ROW_TYPE } from '../../modules/constants';
import { fleetAccountOf, rowsOf, type BrokerRow } from '../rows';

const PAGE = 50;
const MINUTE_MS = 60_000;

/** A unit that needs a frame printed on the printer reserved for it. */
export interface PrintNeed {
  id: string;
  unitId: string;
  orderId: string;
  salesOrderId?: string;
  serialNumber: string;
  attempt: number;
  createdAt: string;
  gcodeUrl: string;
  sha256: string;
}

export const needOf = (row: BrokerRow): PrintNeed => ({
  id: row.id,
  unitId: String(row.metadata?.unitId ?? ''),
  orderId: String(row.metadata?.orderId ?? ''),
  ...(row.metadata?.salesOrderId ? { salesOrderId: String(row.metadata.salesOrderId) } : {}),
  serialNumber: String(row.metadata?.serialNumber ?? ''),
  attempt: Number(row.metadata?.attempt ?? 1),
  createdAt: String(row.created_at ?? ''),
  gcodeUrl: String(row.metadata?.gcodeUrl ?? ''),
  sha256: String(row.metadata?.sha256 ?? ''),
});

/** A need waited past the reservation window without its printer coming free. */
export const isLapsed = (need: PrintNeed, now: number) => now - Date.parse(need.createdAt) > RESERVATION_MINUTES * MINUTE_MS;

/** The idle rows of the printers the needs name, by serial number. */
async function idlePrinters(lt: LTClient, needs: PrintNeed[]): Promise<Map<string, BrokerRow>> {
  if (!needs.length) return new Map();
  const found = await lt.escalations.searchByFacets({
    role: ROLE.PRINTER,
    status: ESCALATION_STATUS.PENDING,
    subtypes: [PRINTER_STATE.IDLING],
    anyOf: needs.map((need) => ({ serialNumber: need.serialNumber })),
    limit: PAGE,
  });
  return new Map(rowsOf(found).map((row) => [String(row.metadata?.serialNumber ?? ''), row]));
}

/** Hold the need for its printer and start the print. */
async function bindPrint(lt: LTClient, need: PrintNeed, printer: BrokerRow): Promise<boolean> {
  const result = await lt.escalations.bind({
    need: { id: need.id, holdMinutes: PRINT_CLAIM_MINUTES },
    offer: {
      signalKey: String(printer.signal_key ?? printer.metadata?.signalKey ?? ''),
      payload: { needId: need.id, unitId: need.unitId, orderId: need.orderId, salesOrderId: need.salesOrderId, gcodeUrl: need.gcodeUrl, sha256: need.sha256, attempt: need.attempt },
    },
    assignee: fleetAccountOf(printer),
  });
  return Boolean((result as { data?: { bound?: boolean } }).data?.bound);
}

/**
 * Start each unit's print on the printer the prioritizing broker reserved for
 * it. A unit whose printer did not come free in the reservation window asks
 * for a printer again.
 */
export async function matchPrinting({ lt, signal }: BrokerContext): Promise<BrokerPass> {
  const listed = await lt.escalations.listAvailable({ role: ROLE.PRINTING, type: ROW_TYPE.NEED, limit: PAGE });
  const waiting = rowsOf(listed).map(needOf).filter((need) => need.serialNumber);
  const idle = await idlePrinters(lt, waiting);
  const now = Date.now();

  let matched = 0;
  let lapsed = 0;
  for (const need of waiting) {
    if (signal.aborted) break;
    const printer = idle.get(need.serialNumber);
    if (printer) {
      if (await bindPrint(lt, need, printer)) matched++;
    } else if (isLapsed(need, now)) {
      const result = await lt.escalations.resolve({ id: need.id, resolverPayload: { outcome: OUTCOME.UNRESERVED, code: `${need.serialNumber} was not free` } });
      if (result.status < 400) lapsed++;
    }
  }
  return { again: matched > 0 && waiting.length >= PAGE, counts: { waiting: waiting.length, matched, lapsed } };
}
