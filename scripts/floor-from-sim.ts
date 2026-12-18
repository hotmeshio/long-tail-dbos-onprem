import { readFileSync, writeFileSync } from 'node:fs';

import { floorOf } from '../src/floor/floor-file';
import { simFloor } from '../src/floor/sim-floor';

/**
 * Write a floor file from a simulator's compose file, and print the settings
 * that point the site at it.
 *
 *   npx tsx scripts/floor-from-sim.ts <compose.yml> <host> [line] [gantry] [covering] [trimming]
 *
 * The access codes come from the simulator's bambu_env.txt, added to .env beside these.
 */
const [composePath, host, line = 'cell-0', gantry = 'gantry-01', covering = 'gluer-01', trimming = 'trimmer-01'] = process.argv.slice(2);
if (!composePath || !host) throw new Error('usage: floor-from-sim.ts <compose.yml> <host> [line] [gantry] [covering] [trimming]');

const floor = simFloor(readFileSync(composePath, 'utf8'), { host, line, gantry, covering, trimming });
const out = `floors/${floor.siteId}.json`;
floorOf({ machines: floor.machines }, out);
writeFileSync(out, `${JSON.stringify({ machines: floor.machines }, null, 2)}\n`);

const env = { ...floor.env, SITE_FLOOR_FILE: `/app/${out}` };
process.stdout.write(`# ${floor.machines.length} machines written to ${out}\n${Object.entries(env).map(([key, value]) => `${key}=${value}`).join('\n')}\n`);
