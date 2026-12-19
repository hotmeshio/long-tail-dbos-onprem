import { readFileSync, writeFileSync } from 'node:fs';

import { SITE_TOKEN, floorOf } from '../src/floor/floor-file';
import { simFloor } from '../src/floor/sim-floor';

/**
 * Write floors/sim.json from a simulator's compose file, and print the
 * settings that point the site at it, the printers' access codes among them.
 *
 *   npx tsx scripts/floor-from-sim.ts <compose.yml> <host> [ftps base port|off] [line] [gantry] [covering] [trimming] > .env
 */
const [composePath, host, ftps = 'off', line = 'cell-0', gantry = 'gantry-01', covering = 'gluer-01', trimming = 'trimmer-01'] = process.argv.slice(2);
if (!composePath || !host) throw new Error('usage: floor-from-sim.ts <compose.yml> <host> [ftps base port|off] [line] [gantry] [covering] [trimming]');
const ftpsBase = ftps === 'off' ? undefined : Number(ftps);
if (ftpsBase !== undefined && !Number.isInteger(ftpsBase)) throw new Error(`the FTPS base port must be a number or off, got "${ftps}"`);

const floor = simFloor(readFileSync(composePath, 'utf8'), { host, line, gantry, covering, trimming, ftpsBase });
const out = 'floors/sim.json';
const text = `${JSON.stringify({ machines: floor.machines }, null, 2)}\n`;
floorOf(JSON.parse(text.replaceAll(SITE_TOKEN, floor.siteId)), out);
writeFileSync(out, text);

const env = { ...floor.env, SITE_FLOOR_FILE: `/app/${out}` };
process.stdout.write(`# ${floor.machines.length} machines written to ${out}\n${Object.entries(env).map(([key, value]) => `${key}=${value}`).join('\n')}\n`);
