import { FLEET, PROCESS } from '../modules/constants';
import type { MachineRequest } from './machine-request';
import { PRINTER_SIDE, positionOf, type Cubby } from './printer-identity';

/**
 * A simulator's floor, read from the compose file it generates: one service
 * per printer, named by its cubby (`acme-0-L-1-3`: site, cell, side, row,
 * column), with its MQTT broker published on a host port. The cubby name is
 * the printer's device id, so it is the serial its reports name.
 */
export interface SimFloorOptions {
  /** The host the simulator's ports are published on. */
  host: string;
  /** The production line the simulator's machines name on the wire. */
  line: string;
  gantry: string;
  covering: string;
  trimming: string;
  /** The host port of the first printer's FTPS, each next printer on the next port; unset, the site copies no files. */
  ftpsBase?: number;
}

export interface SimPrinter { name: string; port: number; cubby: Cubby }

export interface SimFloor { siteId: string; machines: MachineRequest[]; env: Record<string, string> }

const CUBBY = /^(.+)-(\d+)-([LR])-(\d+)-(\d+)$/;
/** The simulator's access code for a printer is this base plus the printer's position. */
export const SIM_ACCESS_CODE_BASE = 10_000_000;

/** A cubby name read as its site and rack place; null for any other name. */
export function readCubby(name: string): { siteId: string; cubby: Cubby } | null {
  const match = CUBBY.exec(name);
  if (!match) return null;
  const [, siteId, , side, row, column] = match;
  return { siteId, cubby: { row: Number(row), column: Number(column), side: side === 'L' ? PRINTER_SIDE.LEFT : PRINTER_SIDE.RIGHT } };
}

/** Each printer service in the compose file: its cubby name and the host port of its broker. */
export function simPrinters(compose: string): SimPrinter[] {
  const printers: SimPrinter[] = [];
  let port: number | null = null;
  for (const line of compose.split('\n')) {
    const published = /^\s+- '(\d+):8883'/.exec(line);
    if (published) port = Number(published[1]);
    const named = /^\s+SIM_PRINTER: (\S+)/.exec(line);
    if (!named) continue;
    const read = readCubby(named[1]);
    if (!read || port === null) throw new Error(`printer ${named[1]} has no cubby name or no published broker port`);
    printers.push({ name: named[1], port, cubby: read.cubby });
    port = null;
  }
  return printers;
}

/** The floor file's machines and the settings the site needs to reach them. */
export function simFloor(compose: string, options: SimFloorOptions): SimFloor {
  const printers = simPrinters(compose);
  if (!printers.length) throw new Error('the compose file names no printers');
  const siteId = readCubby(printers[0].name)!.siteId;
  const { line } = options;
  const machines: MachineRequest[] = [
    ...printers.map(({ name, cubby }) => ({ fleetId: FLEET.PRINTER, machineId: name, serialNumber: name, position: positionOf(cubby), line })),
    { fleetId: FLEET.GANTRY, machineId: options.gantry, serialNumber: options.gantry, line },
    { fleetId: FLEET.COVERER, machineId: options.covering, serialNumber: options.covering, process: PROCESS.COVERING, recipe: 'REC-COVER-STD', line },
    { fleetId: FLEET.TRIMMER, machineId: options.trimming, serialNumber: options.trimming, process: PROCESS.TRIMMING, recipe: 'REC-TRIM-STD', line },
  ];
  const { ftpsBase } = options;
  const env = {
    SITE_ID: siteId,
    LINES: line,
    SITE_FLOOR: 'file',
    BAMBU_HOSTS: `*:${options.host}`,
    BAMBU_MQTT_PORTS: printers.map(({ name, port }) => `${name}:${port}`).join(','),
    BAMBU_ACCESS_CODES: printers.map(({ name, cubby }) => `${name}:${SIM_ACCESS_CODE_BASE + positionOf(cubby)}`).join(','),
    ...(ftpsBase
      ? { BAMBU_FTPS: 'on', BAMBU_FTPS_PORTS: printers.map(({ name, cubby }) => `${name}:${ftpsBase + positionOf(cubby) - 1}`).join(',') }
      : { BAMBU_FTPS: 'off' }),
  };
  return { siteId, machines, env };
}
