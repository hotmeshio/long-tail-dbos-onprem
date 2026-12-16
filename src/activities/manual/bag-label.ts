// The labels API is not on the SDK's `api` barrel yet; it is read from its module.
import { issueLabels } from '@hotmeshio/long-tail/build/api/labels';

import { workflowBotId } from '../../config/workflow-bot';
import { loadConfig } from '../../modules/config';
import { BAG_LABEL } from '../../modules/manual-line';

export interface Bag { salesOrderId: string; unitCount: number; line: string }

/**
 * Print a set's bag label on the label printer by printing: the bag code a
 * person scans to work the set at every station. A repeat with the same key
 * prints nothing new. Returns the label job's id.
 */
export async function printBagLabel(bag: Bag, idempotencyKey: string): Promise<string> {
  const text = ['target,unitCount,line', `${bag.salesOrderId},${bag.unitCount},${bag.line}`].join('\n');
  const result = await issueLabels({
    template: BAG_LABEL.TEMPLATE,
    source: { kind: 'list', text },
    output: `transport:${BAG_LABEL.TRANSPORT}`,
    destination: loadConfig().labelPrinter,
    idempotencyKey,
  }, { userId: await workflowBotId() });
  if (result.status >= 400) throw new Error(`print the bag label for ${bag.salesOrderId}: ${result.error ?? result.status}`);
  return (result.data as { job?: { id?: string } } | undefined)?.job?.id ?? '';
}
