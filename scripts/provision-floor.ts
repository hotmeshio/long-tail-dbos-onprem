import { tutorialFloor } from '../src/floor/tutorial-floor';
import { requestApi } from '../src/lib/api-request';
import { signIn } from '../src/lib/floor-client';
import { loadConfig } from '../src/modules/config';
import { WORKFLOW } from '../src/modules/constants';

try { require('dotenv/config'); } catch { /* env comes from the shell */ }

const POLL_MS = 500;
const LISTED_TIMEOUT_MS = 30_000;

interface MachineList { machines: Array<{ machineId: string }> }

/** Wait until the fleet lists the machine, so the next one joins the same fleet. */
async function awaitListed(baseUrl: string, token: string, siteId: string, fleetId: string, machineId: string): Promise<void> {
  const deadline = Date.now() + LISTED_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const listed = await requestApi<MachineList>(baseUrl, { method: 'GET', path: `/api/machines/machines?site=${siteId}&fleet=${fleetId}`, token });
    if (listed.machines.some((row) => row.machineId === machineId)) return;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  throw new Error(`${fleetId}/${machineId} was not listed within ${LISTED_TIMEOUT_MS}ms`);
}

/** Provision every machine on the tutorial floor, one at a time. */
async function main(): Promise<void> {
  const config = loadConfig();
  const baseUrl = process.env.SITE_URL || `http://localhost:${config.port}`;
  if (!config.admin.password) throw new Error('LT_ADMIN_PASSWORD is required to provision the floor');
  const token = await signIn(baseUrl, { username: config.admin.user, password: config.admin.password });
  for (const entry of tutorialFloor) {
    await requestApi(baseUrl, {
      method: 'POST',
      path: `/api/workflows/${WORKFLOW.PROVISION_MACHINE}/invoke`,
      token,
      body: { data: entry, metadata: {} },
    });
    await awaitListed(baseUrl, token, config.siteId, entry.fleetId, entry.machine.machineId);
    console.log(`provisioned ${entry.fleetId}/${entry.machine.machineId}`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
