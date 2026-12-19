import { Machines, type FleetDef, type MachineDef } from '@hotmeshio/long-tail';

import { tutorialFloor } from '../src/floor/tutorial-floor';
import { log } from '../src/lib/logger';
import { envFloor, loadMachineMqtt, topicRoots, type MachineMqttConfig } from '../src/modules/config';
import { FLOOR, LOG_EVENTS, PROCESS } from '../src/modules/constants';
import { Floor } from './floor';
import { printerLogin, printerMqttPort } from '../src/floor/printer-access';
import { MockGantry, MockPrinter, MockStation, printerTls, type GantrySettings, type MachineSettings } from './machines';
import { PrinterBroker } from './machines/printer-broker';
import { shareLogin, smbReader, type ReadFile } from './machines/share';
import { PowerSwitch } from './power';
import { Programs } from './program';

type Played = MockPrinter | MockGantry | MockStation;

try { require('dotenv/config'); } catch { /* env comes from the platform */ }

const DEFAULTS = { SITE_ID: 'site-1', TIMEZONE: 'America/Chicago' } as const;
const SECONDS_ENV: Record<string, string> = { [PROCESS.PRINT]: 'PRINT_SECONDS', [PROCESS.MOVE]: 'GANTRY_SECONDS' };
const STATION_SECONDS = 'STATION_SECONDS';

/** Seconds from the environment, or the machine's own cycle time. */
function seconds(name: string, def: MachineDef): number {
  const value = Number(process.env[name] || def.cycleSec);
  if (!(value > 0)) throw new Error(`${name} must be greater than 0, got "${process.env[name]}"`);
  return value;
}

/** A whole count of zero or more; unset reads as zero. */
export function parseCount(name: string, raw: string | undefined): number {
  const count = Number(raw || 0);
  if (!Number.isInteger(count) || count < 0) throw new Error(`${name} must be a whole number of 0 or more, got "${raw}"`);
  return count;
}

/** The mocks play the tutorial floor only: a file floor's machines are real or simulated. */
export const playsFloor = (env: NodeJS.ProcessEnv): boolean => envFloor(env) !== FLOOR.FILE;

/** The tutorial floor's machines, one fleet per fleet id. */
export function floorFleets(siteId: string): FleetDef[] {
  const fleets = new Map<string, FleetDef>();
  for (const { fleetId, machine } of tutorialFloor) {
    const fleet = fleets.get(fleetId) ?? { siteId, fleetId, machines: [] };
    fleet.machines.push(machine);
    fleets.set(fleetId, fleet);
  }
  return [...fleets.values()];
}

/** The gantry's nest from the environment: slots, blanks per refill, how long a part-full nest waits, and whether a restart forgets it. */
export function nestSettings(env: NodeJS.ProcessEnv): Pick<GantrySettings, 'slots' | 'blanksAfterRefill' | 'releaseIdleMs' | 'forgetOnRestart'> {
  const slots = parseCount('GANTRY_NEST_SLOTS', env.GANTRY_NEST_SLOTS);
  const blanks = parseCount('GANTRY_NEST_BLANKS', env.GANTRY_NEST_BLANKS);
  const idle = parseCount('GANTRY_RELEASE_IDLE_SECONDS', env.GANTRY_RELEASE_IDLE_SECONDS);
  if (slots === 1) throw new Error('GANTRY_NEST_SLOTS must be 0 (the default of 6) or at least 2: one slot is kept for the plate a swap takes off');
  if (blanks && slots && blanks >= slots) throw new Error(`GANTRY_NEST_BLANKS must leave a slot empty, got ${blanks} of ${slots}`);
  return {
    ...(slots ? { slots } : {}),
    ...(blanks ? { blanksAfterRefill: blanks } : slots ? { blanksAfterRefill: slots - 1 } : {}),
    ...(idle ? { releaseIdleMs: idle * 1000 } : {}),
    forgetOnRestart: env.GANTRY_FORGET_ON_RESTART === 'true',
  };
}

const argAfter = (argv: string[], flag: string) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);

/**
 * `--machine p1s-04 --address PRN-004` plays one machine the floor does not
 * list, cloned from the first machine of its process (`--process`, print by
 * default): a printer just wheeled onto the floor and added to its fleet from
 * the dashboard.
 */
export function oneMachine(argv: string[], fleets: FleetDef[]): FleetDef | null {
  const machineId = argAfter(argv, '--machine');
  if (!machineId) return null;
  const process = argAfter(argv, '--process') ?? PROCESS.PRINT;
  const fleet = fleets.find((f) => f.machines.some((m) => m.process === process));
  const template = fleet?.machines.find((m) => m.process === process);
  if (!fleet || !template) throw new Error(`no fleet has a ${process} machine to copy for ${machineId}`);
  const address = argAfter(argv, '--address');
  const def: MachineDef = { ...template, machineId, description: `${template.description} (${machineId})`, ...(address ? { address } : {}) };
  if (!address) delete def.address;
  return { ...fleet, machines: [def] };
}

function machinesOf(fleet: FleetDef, mqtt: MachineMqttConfig, floor: Floor, programs: Programs, stationCapacity: number, readFile: () => ReadFile): Played[] {
  return fleet.machines.map((def) => {
    const id = def.machineId;
    const settings: MachineSettings = {
      topicRoot: topicRoots().spec,
      cycleMs: seconds(SECONDS_ENV[def.process] ?? STATION_SECONDS, def) * 1000,
      heartbeats: true,
    };
    if (def.process === PROCESS.PRINT) {
      // A printer hosts its own broker over TLS, with a certificate issued to its serial; the site's connector logs in to it.
      const card = printerLogin(id);
      const tls = printerTls(def.address ?? id);
      const broker = new PrinterBroker(printerMqttPort(id), card.code, tls);
      return new MockPrinter(def, fleet, broker, { cycleMs: settings.cycleMs, heartbeats: settings.heartbeats, programs, card, tls });
    }
    const link = new Machines.MqttMachineLink(mqtt);
    const timezone = process.env.SITE_TIMEZONE || DEFAULTS.TIMEZONE;
    if (def.process === PROCESS.MOVE) {
      return new MockGantry(def, fleet, link, { ...settings, ...nestSettings(process.env), timezone, programs }, floor);
    }
    return new MockStation(def, fleet, link, { ...settings, programs, timezone, readFile: readFile(), capacity: stationCapacity }, floor);
  });
}

async function main(): Promise<void> {
  if (!playsFloor(process.env)) {
    log(LOG_EVENTS.MOCK_FLOOR_SKIPPED, { floor: process.env.SITE_FLOOR });
    return;
  }
  const mqtt = loadMachineMqtt();
  const siteId = process.env.SITE_ID || DEFAULTS.SITE_ID;
  const programs = new Programs(siteId);
  await programs.start(new Machines.MqttMachineLink(mqtt));
  const fleets = floorFleets(siteId);
  const one = oneMachine(process.argv, fleets);
  const floor = new Floor();
  const stationCapacity = Math.max(1, parseCount('STATION_CAPACITY', process.env.STATION_CAPACITY));
  let reader: ReadFile | undefined;
  const readFile = () => (reader ??= smbReader(shareLogin()));
  const machines = (one ? [one] : fleets).flatMap((fleet) => machinesOf(fleet, mqtt, floor, programs, stationCapacity, readFile));
  for (const machine of machines) await machine.start();
  await new PowerSwitch(siteId, machines).start(new Machines.MqttMachineLink(mqtt));

  const stop = () => void Promise.all(machines.map((machine) => machine.stop())).finally(() => process.exit(0));
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}

if (require.main === module) {
  main().catch((err) => {
    log(LOG_EVENTS.FATAL, { error: err instanceof Error ? err.stack : String(err) });
    process.exit(1);
  });
}
