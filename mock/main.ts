import { Machines, type FleetDef, type MachineDef } from '@hotmeshio/long-tail';

import { tutorialFloor } from '../src/floor/tutorial-floor';
import { log } from '../src/lib/logger';
import { LOG_EVENTS, PROCESS } from '../src/modules/constants';
import { Floor } from './floor';
import { printerLogin } from '../src/floor/printer-access';
import { MockGantry, MockPrinter, MockStation, cardTls, type MachineSettings, type PrinterAlarm } from './machines';
import type { CardTls } from './machines/printer-card';
import { printErrorOf } from './machines/printer';
import { shareLogin, smbReader, type ReadFile } from './machines/share';
import { startHands } from './hands';

type Played = MockPrinter | MockGantry | MockStation;

try { require('dotenv/config'); } catch { /* env comes from the platform */ }

const MQTT_VERSION = 5;
const DEFAULTS = { SITE_ID: 'site-1', TOPIC_ROOT: 'line/v1', TIMEZONE: 'America/Chicago' } as const;
const SECONDS_ENV: Record<string, string> = { [PROCESS.PRINT]: 'PRINT_SECONDS', [PROCESS.MOVE]: 'GANTRY_SECONDS' };
const STATION_SECONDS = 'STATION_SECONDS';
/** How long a plate rides between machines. The floor takes about ten minutes; the sim stands in with seconds. */
const DEFAULT_CONVEYOR_SECONDS = 6;
/** How long a carrier taken off the line waits on the bench before a person sets it back upstream. */
const DEFAULT_BENCH_SECONDS = 15;

/** What the environment tells the mock machines to do wrong. */
export interface Mischief {
  printerAlarms: Record<string, PrinterAlarm>;
  spoolPrints: number;
  gantryRefuses: number;
  gantryEmptyBeds: number;
  gantryWrongTrays: number;
  stationFails: Record<string, string[]>;
  stationPauses: Record<string, string[]>;
  stationFaults: Record<string, string[]>;
}

/** Seconds of zero or more; unset reads as the default. */
export function parseSeconds(name: string, raw: string | undefined, fallback: number): number {
  const value = Number(raw === undefined || raw === '' ? fallback : raw);
  if (!(value >= 0)) throw new Error(`${name} must be 0 or more seconds, got "${raw}"`);
  return value;
}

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

const entries = (raw: string | undefined) => (raw ?? '').split(',').map((entry) => entry.trim()).filter(Boolean);

/** `STATION_FAILS=inspect-01:A-1043,edge-01:A-1042` lists orders per machine. */
export function parseOrders(name: string, raw: string | undefined): Record<string, string[]> {
  const orders: Record<string, string[]> = {};
  for (const pair of entries(raw)) {
    const [machineId, orderId] = pair.split(':');
    if (!machineId || !orderId) throw new Error(`${name} entries read machine:order, got "${pair}"`);
    (orders[machineId] ??= []).push(orderId);
  }
  return orders;
}

/** `PRINTER_ALARMS=p1s-02:0300-8008@40` names, per printer, the error it pauses on (`filament-out` or a code) and the percent it strikes at. */
export function parsePrinterAlarms(raw: string | undefined): Record<string, PrinterAlarm> {
  const alarms: Record<string, PrinterAlarm> = {};
  for (const entry of entries(raw)) {
    const [machineId, rest = ''] = entry.split(':');
    const [code, at] = rest.split('@');
    const percent = Number(at);
    if (!machineId || !code || !at || !(percent >= 0 && percent <= 100)) throw new Error(`PRINTER_ALARMS entries read machine:code@percent, got "${entry}"`);
    printErrorOf(code);
    alarms[machineId] = { code, percent };
  }
  return alarms;
}

/** A whole count of zero or more; unset reads as zero. */
export function parseCount(name: string, raw: string | undefined): number {
  const count = Number(raw || 0);
  if (!Number.isInteger(count) || count < 0) throw new Error(`${name} must be a whole number of 0 or more, got "${raw}"`);
  return count;
}

/**
 * `SPOOL_PRINTS=8` gives every printer a spool that lasts that many prints.
 * Each printer starts one print further into its spool than the one before it,
 * so the fleet runs out one printer at a time. Zero is an endless spool.
 */
export function spoolOf(spoolPrints: number, index: number): { spoolPrints?: number; spoolLeft?: number } {
  return spoolPrints ? { spoolPrints, spoolLeft: spoolPrints - (index % spoolPrints) } : {};
}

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

function machinesOf(fleet: FleetDef, url: string, floor: Floor, mischief: Mischief, stationCapacity: number, tls: () => CardTls, readFile: () => ReadFile): Played[] {
  return fleet.machines.map((def, index) => {
    const id = def.machineId;
    const settings: MachineSettings = {
      topicRoot: process.env.MACHINE_TOPIC_ROOT || DEFAULTS.TOPIC_ROOT,
      cycleMs: seconds(SECONDS_ENV[def.process] ?? STATION_SECONDS, def) * 1000,
      heartbeats: true,
    };
    const link = new Machines.MqttMachineLink({ url, protocolVersion: MQTT_VERSION });
    if (def.process === PROCESS.PRINT) {
      const card = { ...printerLogin(id), tls: tls() };
      return new MockPrinter(def, fleet, link, { topicRoot: settings.topicRoot, cycleMs: settings.cycleMs, heartbeats: settings.heartbeats, alarm: mischief.printerAlarms[id], ...spoolOf(mischief.spoolPrints, index), card });
    }
    const timezone = process.env.SITE_TIMEZONE || DEFAULTS.TIMEZONE;
    if (def.process === PROCESS.MOVE) {
      return new MockGantry(def, fleet, link, {
        ...settings, timezone, refuses: mischief.gantryRefuses, emptyBeds: mischief.gantryEmptyBeds, wrongTrays: mischief.gantryWrongTrays,
      }, floor);
    }
    const orders = { failOrders: mischief.stationFails[id], pauseOrders: mischief.stationPauses[id], faultOrders: mischief.stationFaults[id] };
    return new MockStation(def, fleet, link, { ...settings, ...orders, timezone, readFile: readFile(), capacity: stationCapacity }, floor);
  });
}

async function main(): Promise<void> {
  const url = required('MACHINE_MQTT_URL');
  const mischief: Mischief = {
    printerAlarms: parsePrinterAlarms(process.env.PRINTER_ALARMS),
    spoolPrints: parseCount('SPOOL_PRINTS', process.env.SPOOL_PRINTS),
    gantryRefuses: parseCount('GANTRY_REFUSES', process.env.GANTRY_REFUSES),
    gantryEmptyBeds: parseCount('GANTRY_EMPTY_BEDS', process.env.GANTRY_EMPTY_BEDS),
    gantryWrongTrays: parseCount('GANTRY_WRONG_TRAYS', process.env.GANTRY_WRONG_TRAYS),
    stationFails: parseOrders('STATION_FAILS', process.env.STATION_FAILS),
    stationPauses: parseOrders('STATION_PAUSES', process.env.STATION_PAUSES),
    stationFaults: parseOrders('STATION_FAULTS', process.env.STATION_FAULTS),
  };
  const fleets = floorFleets(process.env.SITE_ID || DEFAULTS.SITE_ID);
  const one = oneMachine(process.argv, fleets);
  const floor = new Floor(
    parseSeconds('CONVEYOR_SECONDS', process.env.CONVEYOR_SECONDS, DEFAULT_CONVEYOR_SECONDS) * 1000,
    parseSeconds('BENCH_SECONDS', process.env.BENCH_SECONDS, DEFAULT_BENCH_SECONDS) * 1000,
  );
  const stationCapacity = Math.max(1, parseCount('STATION_CAPACITY', process.env.STATION_CAPACITY));
  let made: CardTls | undefined;
  const tls = () => (made ??= cardTls());
  let reader: ReadFile | undefined;
  const readFile = () => (reader ??= smbReader(shareLogin()));
  const machines = (one ? [one] : fleets).flatMap((fleet) => machinesOf(fleet, url, floor, mischief, stationCapacity, tls, readFile));
  for (const machine of machines) await machine.start();
  const handsPort = parseCount('HANDS_PORT', process.env.HANDS_PORT);
  const hands = handsPort ? startHands(floor, handsPort) : undefined;

  const stop = () => void Promise.all(machines.map((machine) => machine.stop())).finally(() => { hands?.close(); process.exit(0); });
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}

if (require.main === module) {
  main().catch((err) => {
    log(LOG_EVENTS.FATAL, { error: err instanceof Error ? err.stack : String(err) });
    process.exit(1);
  });
}
