import { conditional } from '@hotmeshio/long-tail-dbos';

import * as needActivities from '../../../activities/escalations/needs';
import * as printFileActivities from '../../../activities/machines/printer-files';
import type { LookupRef } from '../../../knowledge';
import { STEP_ONCE, proxySteps } from '../../../lib/durable';
import { HARVEST_CANCELLED_CODE, OUTCOME, PRINTER_STATE, ROLE, ROW_TYPE, WAIT_TIMEOUT } from '../../../modules/constants';
import { FRAME_VERDICT, NOT_PICKED_CODE, PRINTER_VERDICT, repairCode } from '../../../modules/manual-line';
import { facetsOf, fleetAccount, type PrinterTwinInput } from './printer-input';
import type { PrinterTwinState, PrinterWake } from './printer-states';

const { resolveNeedAs } = proxySteps(needActivities);
const { clearFromPrinter } = proxySteps(printFileActivities, STEP_ONCE);

/** The harvester's verdict on one frame and the printer it came off (`print-harvesting`). */
export interface FrameHarvest {
  frame?: string;
  failReason?: string;
  printer?: string;
  repairReason?: string;
  note?: string;
}

/**
 * A printer on the manual line finished its frame. With no plate to wait for,
 * the print ends the unit's printing need here, and the printer parks the
 * frame's harvest row. The harvester answers it on the set's walk: the
 * frame's verdict is the set's to act on, and the printer's is this twin's.
 * The row carries the reasons the twin pinned, for both selects.
 */
export async function awaitFrameHarvest(key: string, input: PrinterTwinInput, twin: PrinterTwinState, lookups: LookupRef[]): Promise<PrinterWake> {
  const job = twin.job;
  if (!job) return { kind: 'plated', carrierId: null };

  // 1. The frame is printed: the unit's printing need ends
  await resolveNeedAs(fleetAccount(input), job.needId, { outcome: OUTCOME.DONE, serialNumber: input.serialNumber });

  // 2. The frame waits on the printer for the harvester's verdict
  const harvested = await conditional<FrameHarvest>(key, {
    role: ROLE.PRINT_HARVESTING,
    type: ROW_TYPE.NEED,
    subtype: PRINTER_STATE.HARVESTING,
    description: `${job.unitId} on ${input.serialNumber} needs harvesting`,
    priority: 3,
    metadata: {
      ...facetsOf(input),
      unitId: job.unitId,
      orderId: job.orderId,
      ...(job.salesOrderId ? { salesOrderId: job.salesOrderId } : {}),
      attempt: job.attempt,
      machineState: PRINTER_STATE.HARVESTING,
    },
    envelope: { formDefaults: { frame: FRAME_VERDICT.GOOD, printer: PRINTER_VERDICT.KEEP } },
    lookups,
    signalKey: key,
    timeout: WAIT_TIMEOUT.OPERATOR,
  });
  if (job.file) await clearFromPrinter(input.machineId, job.file.name);

  // 3. Keep printing, or go for repair
  if (harvested === null) return { kind: 'trouble', code: HARVEST_CANCELLED_CODE };
  if (!harvested) return { kind: 'trouble', code: NOT_PICKED_CODE };
  if (harvested.printer === PRINTER_VERDICT.REPAIR) return { kind: 'trouble', code: repairCode(harvested.repairReason), note: harvested.note ?? null };
  return { kind: 'plated', carrierId: null };
}
