import { DBOSClient } from '@dbos-inc/dbos-sdk';

import { log } from '../src/lib/logger';
import { dbosSystemDatabaseUrl, loadConfig } from '../src/modules/config';
import { LOG_EVENTS, TASK_QUEUE, WORKFLOW } from '../src/modules/constants';
import type { ManufacturingRuns } from '../src/brokers/cloud-intake';
import { seedStory, storySalesOrders } from '../src/services/story';

try { require('dotenv/config'); } catch { /* env comes from the platform */ }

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
    for (const order of storySalesOrders) log(LOG_EVENTS.STORY_DONE, { ...await seedStory(deps, order) });
  } finally {
    await client.destroy();
  }
}

main().catch((err) => {
  log(LOG_EVENTS.STORY_FAILED, { error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
