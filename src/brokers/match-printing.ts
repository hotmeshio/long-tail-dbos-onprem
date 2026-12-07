import { Machines, type BrokerContext, type BrokerPass } from '@hotmeshio/long-tail';

import { ESCALATION_STATUS, PRINTER_STATE, PRINT_CLAIM_MINUTES, ROLE, ROW_TYPE } from '../modules/constants';
import { pairPrints, type IdlePrinter, type PrintNeed } from '../policy/pair-prints';
import { rowsOf, type BrokerRow } from './rows';

const PAGE = 50;

const needOf = (row: BrokerRow): PrintNeed => ({
  id: row.id,
  orderId: String(row.metadata?.orderId ?? ''),
  priority: Number(row.priority ?? row.metadata?.priority ?? 3),
  attempt: Number(row.metadata?.attempt ?? 1),
  createdAt: String(row.created_at ?? ''),
  printerModel: String(row.metadata?.printerModel ?? ''),
  filament: String(row.metadata?.filament ?? ''),
  gcodeUrl: String(row.metadata?.gcodeUrl ?? ''),
  sha256: String(row.metadata?.sha256 ?? ''),
});

const printerOf = (row: BrokerRow): IdlePrinter => ({
  signalKey: String(row.signal_key ?? row.metadata?.signalKey ?? ''),
  fleetAccount: Machines.controllerName(String(row.metadata?.siteId ?? ''), String(row.metadata?.fleetId ?? '')),
  serialNumber: String(row.metadata?.serialNumber ?? ''),
  printerModel: String(row.metadata?.printerModel ?? ''),
  filament: String(row.metadata?.filament ?? ''),
  idleSince: String(row.created_at ?? ''),
});

/** Bind each order that needs printing to an idle printer that fits it. */
export async function matchPrinting({ lt, signal }: BrokerContext): Promise<BrokerPass> {
  const [needs, offers] = await Promise.all([
    lt.escalations.listAvailable({ role: ROLE.PRINTING, type: ROW_TYPE.NEED, limit: PAGE }),
    lt.escalations.searchByFacets({ role: ROLE.PRINTERS, status: ESCALATION_STATUS.PENDING, subtypes: [PRINTER_STATE.IDLING], limit: PAGE }),
  ]);
  const waiting = rowsOf(needs).map(needOf);
  const idle = rowsOf(offers).map(printerOf).filter((printer) => printer.signalKey);

  let matched = 0;
  for (const { need, printer } of pairPrints(waiting, idle)) {
    if (signal.aborted) break;
    const result = await lt.escalations.bind({
      need: { id: need.id, holdMinutes: PRINT_CLAIM_MINUTES, metadata: { serialNumber: printer.serialNumber } },
      offer: {
        signalKey: printer.signalKey,
        payload: { needId: need.id, orderId: need.orderId, gcodeUrl: need.gcodeUrl, sha256: need.sha256, attempt: need.attempt },
      },
      assignee: printer.fleetAccount,
    });
    if ((result as { data?: { bound?: boolean } }).data?.bound) matched++;
  }
  return { again: matched > 0 && waiting.length >= PAGE, counts: { waiting: waiting.length, idle: idle.length, matched } };
}
