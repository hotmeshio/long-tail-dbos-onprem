import { DBOSClient } from '@dbos-inc/dbos-sdk';

import { log } from '../src/lib/logger';
import { dbosSystemDatabaseUrl, loadConfig } from '../src/modules/config';
import { LOG_EVENTS, TASK_QUEUE, WORKFLOW } from '../src/modules/constants';
import type { ManufacturingRuns } from '../src/brokers/cloud-intake';
import { seedStory, storySalesOrderOf, storySalesOrders } from '../src/services/story';

try { require('dotenv/config'); } catch { /* env comes from the platform */ }

/**
 * Start the story sales orders, or one sales order of a number of units.
 *
 *   npm run seed:story                 S-1001 and S-1002
 *   npm run seed:story -- S-2001 2     S-2001: two units of A-2001
 */
const [salesOrderId, units = '1'] = process.argv.slice(2);

/** Runs started through the DBOS client: the running site picks them up from its queue. */
function clientRuns(client: DBOSClient, appVersion: string): ManufacturingRuns {
  return {
    async has(runId) {
      return (await client.getWorkflow(runId)) !== undefined;
    },
    async start(input) {
      await client.enqueue({ queueName: TASK_QUEUE, workflowName: WORKFLOW.SALES_ORDER_PIPELINE, workflowID: input.escalationId, appVersion }, input);
    },
  };
}

async function main(): Promise<void> {
  const config = loadConfig();
  const client = await DBOSClient.create({ systemDatabaseUrl: dbosSystemDatabaseUrl(config) });
  try {
    const deps = { runs: clientRuns(client, config.dbos.appVersion), workDir: config.assets.workDir };
    const orders = salesOrderId ? [storySalesOrderOf(salesOrderId, Number(units))] : storySalesOrders;
    for (const order of orders) log(LOG_EVENTS.STORY_DONE, { ...await seedStory(deps, order) });
  } finally {
    await client.destroy();
  }
}

main().catch((err) => {
  log(LOG_EVENTS.STORY_FAILED, { error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
