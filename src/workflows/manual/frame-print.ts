import { DBOS } from '@dbos-inc/dbos-sdk';
import { conditional } from '@hotmeshio/long-tail-dbos';

import * as planActivities from '../../activities/order/plan';
import { proxySteps } from '../../lib/durable';
import { OUTCOME, ROLE, ROW_TYPE, WAIT_TIMEOUT, WORKFLOW } from '../../modules/constants';
import type { FramePrintInput } from '../../types/manufacturing';
import { prioritize } from '../demand';
import { needDescription, type NeedResolution } from '../order/order-states';

const { planOrder } = proxySteps(planActivities);

/** Prints one frame may take before a person decides: a failed print is scrap and prints again. */
export const MAX_PRINT_ATTEMPTS = 3;
/** Waits one frame may park: a reservation and a print per attempt, and reservations that lapse. */
const MAX_WAITS = 12;
const REPRINT_PRIORITY = 2;
const FIRST_PRIORITY = 3;

/** How one frame's print ended: printed on a printer, or given up with why. */
export interface FramePrint {
  unitId: string;
  /** The attempt that printed, or the last one tried. */
  attempt: number;
  printed: boolean;
  serialNumber?: string;
  code?: string;
}

/** Ask the prioritizing broker for one printer on the frame's line. */
async function reservePrinter(key: string, input: FramePrintInput, attempt: number): Promise<string | undefined> {
  const reservation = await prioritize(key, {
    ownerId: input.unitId, salesOrderId: input.salesOrderId, printers: 1, profile: input.profile, line: input.line, reprint: attempt > 1,
  });
  return reservation ? reservation.printers?.[0] : undefined;
}

/**
 * Print one frame of a manual set. The frame posts the same printing need an
 * automated unit posts, so the printing broker starts it on its printer the
 * same way. The printer ends the need when the frame is printed and holds the
 * frame for the harvester. A print that fails is scrap: the frame asks for a
 * printer and prints again, up to three prints.
 */
export async function framePrint(input: FramePrintInput): Promise<FramePrint> {
  const { unitId } = input;

  // 1. How the frame is printed
  const plan = await planOrder({ escalationId: input.escalationId, item: input.item, profile: input.profile });

  // 2. Print on the reserved printer, or reserve one first
  let attempt = input.attempt;
  let serialNumber = input.serialNumber;
  const lastAttempt = input.attempt + MAX_PRINT_ATTEMPTS - 1;
  let code = 'the frame waited too often';
  for (let n = 1; n <= MAX_WAITS; n++) {
    if (!serialNumber) serialNumber = await reservePrinter(`${unitId}-${attempt}-${n}-prioritizing`, input, attempt);
    if (!serialNumber) return { unitId, attempt, printed: false, code: 'no printer was reserved' };
    const key = `${unitId}-${attempt}-${n}-printing`;
    const priority = attempt > 1 ? REPRINT_PRIORITY : FIRST_PRIORITY;
    const printed = await conditional<NeedResolution>(key, {
      role: ROLE.PRINTING,
      type: ROW_TYPE.NEED,
      subtype: ROLE.PRINTING,
      description: needDescription(unitId, ROLE.PRINTING),
      priority,
      metadata: {
        unitId, orderId: input.item.orderId, salesOrderId: input.salesOrderId, attempt, priority, ...plan.print, serialNumber, line: input.line,
      },
      signalKey: key,
      withResolution: true,
      timeout: WAIT_TIMEOUT.OPERATOR,
    });
    if (printed && printed.outcome === OUTCOME.DONE) return { unitId, attempt, printed: true, serialNumber };
    // The reservation lapsed before the print started: ask again, as the same attempt.
    if (printed && printed.outcome === OUTCOME.UNRESERVED) {
      serialNumber = undefined;
      continue;
    }
    code = printed ? printed.code ?? printed.note ?? 'print-failed' : printed === null ? 'the printing wait was cancelled' : 'the printing wait expired';
    if (printed === null || attempt >= lastAttempt) return { unitId, attempt, printed: false, serialNumber, code };
    attempt += 1;
    serialNumber = undefined;
  }
  return { unitId, attempt, printed: false, code };
}

export const framePrintWorkflow = DBOS.registerWorkflow(framePrint, { name: WORKFLOW.MANUAL_PRINT });
