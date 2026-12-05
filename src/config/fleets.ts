import { resolve } from 'node:path';

import { Machines, type FleetDef, type MachineDef } from '@hotmeshio/long-tail';

import type { AppConfig } from '../modules/config';
import { GANTRY_OP } from '../modules/constants';

/**
 * The printers. Code seeds the fleet once and the registry owns it after
 * (`reset: false`), so a printer joins or leaves the running site from the
 * dashboard or the API.
 */
export function loadPrinters(config: AppConfig): FleetDef {
  return { ...Machines.loadFleet(resolve(config.printers.file)), reset: false };
}

/** The cell: the gantry that moves plates between the printers and the conveyor. */
export function loadCell(config: AppConfig): FleetDef {
  return Machines.loadFleet(resolve(config.cell.file));
}

/** Finishing: the gluers and trimmers a printed frame passes on the conveyor. */
export function loadFinishing(config: AppConfig): FleetDef {
  return Machines.loadFleet(resolve(config.finishing.file));
}

/** The lens line: the stations a finished frame passes on its way to final fit. */
export function loadLensLine(config: AppConfig): FleetDef {
  return Machines.loadFleet(resolve(config.lensLine.file));
}

const MOVE_ARGS = { type: 'object', required: ['printer', 'plateId'], properties: { printer: { type: 'string' }, plateId: { type: 'string' } } };

/** What the gantry speaks: the generic protocol, and its two moves as commands of its own. */
export function gantryCodec(root: string) {
  return (fleet: FleetDef): Machines.FleetCodec =>
    Machines.genericCodec({ root, line: fleet, rowOps: Object.values(GANTRY_OP).map((op) => ({ op, args: MOVE_ARGS })) });
}

/** Every fleet the site runs, each with what it speaks. */
export function siteFleets(config: AppConfig, root: string): FleetDef[] {
  return [
    loadPrinters(config),
    { ...loadCell(config), codec: gantryCodec(root) },
    loadFinishing(config),
    loadLensLine(config),
  ];
}

/** A station's first recipe at its newest version. */
export function stationRecipe(station: MachineDef): { id: string; version: string } {
  const [id, versions] = Object.entries(station.recipes)[0] ?? [];
  const version = versions?.[versions.length - 1];
  if (!id || !version) throw new Error(`machine ${station.machineId} declares no recipe`);
  return { id, version };
}
