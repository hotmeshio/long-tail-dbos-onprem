import { conditional } from '@hotmeshio/long-tail-dbos';

import * as needActivities from '../../../activities/escalations/needs';
import * as printFileActivities from '../../../activities/machines/printer-files';
import { STEP_ONCE, proxySteps } from '../../../lib/durable';
import { HARVEST_CANCELLED_CODE, OUTCOME, PRINTER_STATE, ROLE, ROW_TYPE, WAIT_TIMEOUT } from '../../../modules/constants';
import { NOT_PICKED_CODE, handPickKey, repairCode } from '../../../modules/manual-line';
import { facetsOf, fleetAccount, type PrinterTwinInput } from './printer-input';
import type { PrinterTwinState, PrinterWake } from './printer-states';

const { resolveNeedAs } = proxySteps(needActivities);
const { clearFromPrinter } = proxySteps(printFileActivities, STEP_ONCE);

/** What the harvester said about this printer, relayed from the set's harvest row. */
export interface HandPick {
  /** The frame on this printer failed and prints again elsewhere. */
  failed?: boolean;
  /** The printer goes for repair, with the harvester's reason. */
  repair?: boolean;
  reason?: string | null;
}

/**
 * A printer on the manual line finished its frame. With no plate to wait for,
 * the print ends the unit's printing need here, and the printer holds its
 * frame until the harvester picks the whole set off its printers. The set's
 * harvest row relays the harvester's answer for this printer: print again, or
 * go for repair.
 */
export async function awaitHandPick(_key: string, input: PrinterTwinInput, twin: PrinterTwinState): Promise<PrinterWake> {
  const job = twin.job;
  if (!job) return { kind: 'plated', carrierId: null };

  // 1. The frame is printed: the unit's printing need ends
  await resolveNeedAs(fleetAccount(input), job.needId, { outcome: OUTCOME.DONE, serialNumber: input.serialNumber });

  // 2. The printer holds the frame until the harvester picks the set
  const key = handPickKey(job.unitId, job.attempt);
  const picked = await conditional<HandPick>(key, {
    role: ROLE.PRINTER,
    type: ROW_TYPE.NEED,
    subtype: PRINTER_STATE.HARVESTING,
    description: `${input.serialNumber} holds ${job.unitId} for the harvester`,
    priority: 3,
    metadata: { ...facetsOf(input), unitId: job.unitId, orderId: job.orderId, attempt: job.attempt, machineState: PRINTER_STATE.HARVESTING },
    signalKey: key,
    timeout: WAIT_TIMEOUT.OPERATOR,
  });
  if (job.file) await clearFromPrinter(input.machineId, job.file.name);

  // 3. Print again, or go for repair
  if (picked === null) return { kind: 'trouble', code: HARVEST_CANCELLED_CODE };
  if (!picked) return { kind: 'trouble', code: NOT_PICKED_CODE };
  if (picked.repair) return { kind: 'trouble', code: repairCode(picked.reason) };
  return { kind: 'plated', carrierId: null };
}
