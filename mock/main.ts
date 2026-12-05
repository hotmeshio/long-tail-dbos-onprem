import { resolve } from 'node:path';

import { Machines, type FleetDef, type MachineDef } from '@hotmeshio/long-tail';

import { log } from '../src/lib/logger';
import { LOG_EVENTS } from '../src/modules/constants';
import { Floor } from './floor';
import { MockGantry } from './gantry';
import type { MachineSettings, MockMachine } from './machine';
import { MockPrinter } from './printer';
import { MockStation } from './station';

try { require('dotenv/config'); } catch { /* env comes from the platform */ }

const MQTT_VERSION = 5;
const PROCESS = { PRINT: 'print', MOVE: 'move', GLUE: 'glue' } as const;
const DEFAULTS = {
  FLEETS: ['fleets/printers.json', 'fleets/cell.json', 'fleets/finishing.json', 'fleets/lens-line.json'],
  TOPIC_ROOT: 'line/v1',
} as const;
const SECONDS_ENV: Record<string, string> = { [PROCESS.PRINT]: 'PRINT_SECONDS', [PROCESS.MOVE]: 'GANTRY_SECONDS', [PROCESS.GLUE]: 'GLUE_SECONDS' };

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

/** Seconds from the environment, or the machine's own cycle time. */
function seconds(name: string, def: MachineDef): number {
  const value = Number(process.env[name] || def.cycleSec);
  if (!(value > 0)) throw new Error(`${name} must be greater than 0, got "${process.env[name]}"`);
  return value;
}

/** `STATION_REJECTS=inspect-01:A-1044,p1s-01:A-1045` lists, per machine, the orders its first job fails on. */
export function parseRejects(raw: string | undefined): Record<string, string[]> {
  const rejects: Record<string, string[]> = {};
  for (const pair of (raw ?? '').split(',').map((entry) => entry.trim()).filter(Boolean)) {
    const [machineId, orderId] = pair.split(':');
    if (!machineId || !orderId) throw new Error(`STATION_REJECTS entries read machine:order, got "${pair}"`);
    (rejects[machineId] ??= []).push(orderId);
  }
  return rejects;
}

/** The fleet files to play: FLEET_FILES (comma separated), or every fleet the site runs. */
export function fleetFiles(raw: string | undefined): string[] {
  const files = (raw ?? '').split(',').map((f) => f.trim()).filter(Boolean);
  return files.length ? files : [...DEFAULTS.FLEETS];
}

const argAfter = (argv: string[], flag: string) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);

/**
 * `--machine p1s-04 --address PRN-004` plays one machine the fleet files do not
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

function machinesOf(fleet: FleetDef, url: string, rejects: Record<string, string[]>): MockMachine[] {
  const floor = new Floor();
  return fleet.machines.map((def) => {
    const settings: MachineSettings = {
      topicRoot: process.env.MACHINE_TOPIC_ROOT || DEFAULTS.TOPIC_ROOT,
      cycleMs: seconds(SECONDS_ENV[def.process] ?? 'STATION_SECONDS', def) * 1000,
      heartbeats: true,
      failOrders: rejects[def.machineId],
    };
    const link = new Machines.MqttMachineLink({ url, protocolVersion: MQTT_VERSION });
    if (def.process === PROCESS.PRINT) return new MockPrinter(def, fleet, link, settings);
    if (def.process === PROCESS.MOVE) return new MockGantry(def, fleet, link, settings);
    return new MockStation(def, fleet, link, settings, floor);
  });
}

async function main(): Promise<void> {
  const url = required('MACHINE_MQTT_URL');
  const rejects = parseRejects(process.env.STATION_REJECTS);
  const fleets = fleetFiles(process.env.FLEET_FILES).map((file) => Machines.loadFleet(resolve(file)));
  const one = oneMachine(process.argv, fleets);
  const machines = one ? machinesOf(one, url, rejects) : fleets.flatMap((fleet) => machinesOf(fleet, url, rejects));
  for (const machine of machines) await machine.start();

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
