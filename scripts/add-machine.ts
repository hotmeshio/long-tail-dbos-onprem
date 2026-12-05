import { loadPrinters } from '../src/config/fleets';
import { signIn } from '../src/lib/floor-client';
import { log } from '../src/lib/logger';
import { envStr, loadConfig } from '../src/modules/config';
import { LOG_EVENTS } from '../src/modules/constants';
import { addMachine } from '../src/services/onboard';

try { require('dotenv/config'); } catch { /* env comes from the platform */ }

const argAfter = (flag: string) => (process.argv.includes(flag) ? process.argv[process.argv.indexOf(flag) + 1] : undefined);

/** `--attr bay=4 --attr nozzle=0.6` sets attributes; numbers and booleans keep their type. */
function attributes(): Record<string, string | number | boolean> {
  const attrs: Record<string, string | number | boolean> = {};
  process.argv.forEach((arg, i) => {
    if (arg !== '--attr') return;
    const [key, raw = ''] = (process.argv[i + 1] ?? '').split('=');
    if (!key) throw new Error('--attr reads key=value');
    attrs[key] = raw === 'true' ? true : raw === 'false' ? false : raw !== '' && !Number.isNaN(Number(raw)) ? Number(raw) : raw;
  });
  return attrs;
}

async function main(): Promise<void> {
  const machineId = argAfter('--machine');
  if (!machineId) throw new Error('usage: npm run add-machine -- --machine p1s-04 [--address PRN-004] [--fleet print-1] [--process print] [--attr bay=4]');
  const config = loadConfig();
  const printers = loadPrinters(config);
  if (!config.admin.password) throw new Error('LT_ADMIN_PASSWORD is required to add a machine');
  const siteUrl = envStr(process.env, 'SITE_URL', `http://localhost:${config.port}`);
  const token = await signIn(siteUrl, { username: config.admin.user, password: config.admin.password });
  const machine = await addMachine(siteUrl, token, {
    siteId: argAfter('--site') ?? printers.siteId,
    fleetId: argAfter('--fleet') ?? printers.fleetId,
    machineId,
    address: argAfter('--address'),
    attributes: attributes(),
  }, argAfter('--process'));
  log(LOG_EVENTS.MACHINE_ADDED, { machine });
}

main().catch((err) => {
  log(LOG_EVENTS.MACHINE_ADD_FAILED, { error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
