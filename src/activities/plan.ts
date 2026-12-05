import { Machines, type FleetDef, type MachineDef } from '@hotmeshio/long-tail';

import { loadCell, loadFinishing, loadLensLine, loadPrinters, stationRecipe } from '../config/fleets';
import { loadConfig } from '../modules/config';
import { ASSET, ROLE, WAIT_TIMEOUT } from '../modules/constants';
import { assetUrl } from '../services/asset-server';
import type { MakeGlassesInput } from '../types/production';

/** One machine in a fleet as an order's route sees it. */
export interface StationPlan {
  machineId: string;
  role: string;
  process: string;
  recipeId: string;
  recipeVersion: string;
}

/** A machine as rows address it. */
export interface MachineRef {
  siteId: string;
  fleetId: string;
  machineId: string;
  role: string;
}

export interface FleetPlan {
  siteId: string;
  fleetId: string;
  /** People who decide a unit that stopped. */
  operatorRole: string;
  /** People who take a unit off the line. */
  exitRole: string;
  /** How long one handoff waits for its receipt. */
  timeout: string;
}

export interface PrintPlan extends FleetPlan {
  /** The printer a print goes to when no printer's twin is idle, and its serial number. */
  fallback: StationPlan;
  fallbackSerial: string;
  model: string;
  artifactUrl: string;
  artifactSha256: string;
}

/** The cell between the printers and finishing: the gantry, and how long one move may take. */
export interface CellPlan {
  gantry: MachineRef;
  moveTimeout: string;
}

/** Finishing: a gluer, then a trimmer, chosen when the frame reaches them. */
export interface FinishingPlan extends FleetPlan {
  gluers: StationPlan[];
  trimmers: StationPlan[];
}

export interface LensPlan extends FleetPlan {
  stations: StationPlan[];
  /** Per machine id, the people who do that station's work by hand. */
  handRoles: Record<string, string>;
}

export interface PackPlan {
  binKey: string;
  destination: string;
  max: number;
  timeout: string;
  packageTimeout: string;
}

export interface OrderPlan {
  site: string;
  print: PrintPlan;
  cell: CellPlan;
  finishing: FinishingPlan;
  lens: LensPlan;
  pack: PackPlan;
  report: { baseSeconds: number; capSeconds: number };
}

const HAND_PROCESS = 'mount';
const GLUE_PROCESS = 'glue';
const TRIM_PROCESS = 'trim';

function stationPlan(station: MachineDef): StationPlan {
  const recipe = stationRecipe(station);
  return {
    machineId: station.machineId,
    role: Machines.machineRole(station),
    process: station.process,
    recipeId: recipe.id,
    recipeVersion: recipe.version,
  };
}

function fleetPlan(fleet: FleetDef, timeout: string): FleetPlan {
  return {
    siteId: fleet.siteId,
    fleetId: fleet.fleetId,
    operatorRole: Machines.operatorRole(fleet),
    exitRole: Machines.exitRole(fleet),
    timeout,
  };
}

/** The stations whose work a person can do by hand, when the fleet names those people as receivers. */
function handRoles(fleet: FleetDef): Record<string, string> {
  if (!Machines.receiverRoles(fleet).includes(ROLE.HAND_MOUNT)) return {};
  const roles: Record<string, string> = {};
  for (const station of fleet.machines) {
    if (station.process === HAND_PROCESS) roles[station.machineId] = ROLE.HAND_MOUNT;
  }
  return roles;
}

/** Read the site's settings once per order, as a step, so a replay sees the values the order started with. */
export async function planOrder(input: MakeGlassesInput): Promise<OrderPlan> {
  const config = loadConfig();
  const printers = loadPrinters(config);
  const cell = loadCell(config);
  const finishing = loadFinishing(config);
  const lensLine = loadLensLine(config);
  const gantry = Machines.machineById(cell, config.cell.gantry);
  const fallback = Machines.machineById(printers, config.printers.printer);
  const frame = input.assets.find((asset) => asset.as === ASSET.FRAME);
  if (!frame) throw new Error(`order ${input.orderId} has no "${ASSET.FRAME}" file to print`);
  return {
    site: printers.siteId,
    print: {
      ...fleetPlan(printers, config.printers.printTimeout),
      fallback: stationPlan(fallback),
      fallbackSerial: fallback.address ?? fallback.machineId,
      model: config.printers.printModel,
      artifactUrl: assetUrl(config.assets.baseUrl, input.escalationId, frame.name),
      artifactSha256: frame.sha256,
    },
    cell: {
      gantry: { siteId: cell.siteId, fleetId: cell.fleetId, machineId: gantry.machineId, role: Machines.machineRole(gantry) },
      moveTimeout: config.cell.moveTimeout,
    },
    finishing: {
      ...fleetPlan(finishing, config.finishing.handoffTimeout),
      gluers: finishing.machines.filter((m) => m.process === GLUE_PROCESS).map(stationPlan),
      trimmers: finishing.machines.filter((m) => m.process === TRIM_PROCESS).map(stationPlan),
    },
    lens: {
      ...fleetPlan(lensLine, config.lensLine.handoffTimeout),
      stations: lensLine.machines.map(stationPlan),
      handRoles: handRoles(lensLine),
    },
    pack: {
      binKey: config.bin.key,
      destination: config.bin.destination,
      max: config.bin.max,
      timeout: config.bin.timeout,
      packageTimeout: WAIT_TIMEOUT.PACKAGE,
    },
    report: config.report,
  };
}
