import { Machines, type MachineIdent } from '@hotmeshio/long-tail';

import type { Cubby } from '../../floor/printer-identity';
import { GANTRY_MOVE } from '../../modules/constants';
import { MESSAGE, commandMessage, requestMessage, stableMessageId, type SpecCommand, type WireMessage } from '../spec';

/** The action types `schedule_gantry` takes, lower case as the spec writes them. */
export const ACTION_TYPE = { LOAD: 'load', UNLOAD: 'unload', SWAP: 'swap' } as const;

/** What the gantry is told in one `schedule_gantry`, beyond its envelope and `retry`. */
export interface MoveFields {
  /** The action's id: the handoff's job id, which every report of the action echoes. */
  action_id: string;
  /** The finished print an unload clears; for a load, the plating need it fills. */
  process_job_id: string;
  printer_id: string;
  /** Where the printer is installed, as the site names it. */
  printer_location: string;
  /** Where the gantry goes: the printer's row, column and side (0 left, 1 right) in the rack. */
  printer_row: number;
  printer_column: number;
  printer_side: number;
  action_type: string;
  plate_type: string | null;
  /** The plate expected on the bed for an unload; null for a load, so the gantry picks the blank. */
  carrier_id: string | null;
  /** Unload only: the gantry seats a blank in the same visit when it has one. */
  allow_swap?: boolean;
}

/** A plate the site knows is in the gantry's nest, as `restore_gantry_state` carries it. */
export interface NestPlate {
  carrier_id: string;
  action_id: string | null;
  process_job_id: string | null;
  product_id: string | null;
}

/** Drops a map's oldest entry once it holds more than `limit`. */
function bound<K, V>(map: Map<K, V>, limit: number): void {
  if (map.size > limit) map.delete(map.keys().next().value as K);
}

/**
 * The commands sent to the gantry, by `action_id` and by message id, so its
 * answer finds the gateway's command; and each unload's finished print, so its
 * `product_exit`, which names no action, finds the action that took it.
 */
export class SentMoves {
  private readonly byKey = new Map<string, string>();
  private readonly loads = new Map<string, true>();
  private readonly actions = new Map<string, string>();

  constructor(private readonly limit = 1000) {}

  note(key: string, cmdId: string): void {
    this.byKey.set(key, cmdId);
    bound(this.byKey, this.limit);
  }

  cmdOf(key: unknown): string | undefined {
    return typeof key === 'string' ? this.byKey.get(key) : undefined;
  }

  /** An action that seats a plate on a bare bed: its placed report is its only report. */
  noteLoad(actionId: string): void {
    this.loads.set(actionId, true);
    bound(this.loads, this.limit);
  }

  isLoad(actionId: unknown): boolean {
    return typeof actionId === 'string' && this.loads.has(actionId);
  }

  /** The finished print an unload clears, by the action that clears it. */
  noteJob(processJobId: string, actionId: string): void {
    this.actions.set(processJobId, actionId);
    bound(this.actions, this.limit);
  }

  actionOf(processJobId: unknown): string | undefined {
    return typeof processJobId === 'string' ? this.actions.get(processJobId) : undefined;
  }
}

const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

const isCubby = (cubby: Partial<Cubby> | undefined): cubby is Cubby =>
  [cubby?.row, cubby?.column, cubby?.side].every((n) => Number.isInteger(n) && (n as number) >= 0);

/** The action a gantry handoff asks for, from the dispatch the gateway built out of it. Null when it names no printer. */
export function moveFields(command: SpecCommand): MoveFields | null {
  const args = (command.args ?? {}) as Record<string, any>;
  const parameters = (args.parameters ?? {}) as Record<string, unknown>;
  const unit = Array.isArray(args.units) ? args.units[0] : null;
  const location = text(parameters.printerLocation);
  const printerId = text(parameters.printerId);
  const cubby = parameters.cubby as Partial<Cubby> | undefined;
  if (!location || !printerId || !args.jobId || !isCubby(cubby)) return null;
  const actionId = String(args.jobId);
  const load = parameters.action === GANTRY_MOVE.LOAD;
  return {
    action_id: actionId,
    process_job_id: text(parameters.printJobId) ?? actionId,
    printer_id: printerId,
    printer_location: location,
    printer_row: cubby.row,
    printer_column: cubby.column,
    printer_side: cubby.side,
    action_type: load ? ACTION_TYPE.LOAD : ACTION_TYPE.UNLOAD,
    plate_type: text(parameters.plateType),
    carrier_id: load ? null : text(unit?.carrierId),
    ...(load ? {} : { allow_swap: true }),
  };
}

/** The plates a restore names, each with its ids or null. */
export const nestPlates = (nest: unknown): NestPlate[] => (Array.isArray(nest) ? nest : [])
  .filter((plate) => text(plate?.carrier_id))
  .map((plate) => ({
    carrier_id: String(plate.carrier_id),
    action_id: text(plate.action_id),
    process_job_id: text(plate.process_job_id),
    product_id: text(plate.product_id),
  }));

/** A question to the gantry about itself, answered by a `gantry_state` naming this message. */
function stateRequest(root: string, timezone: string, ident: MachineIdent, command: SpecCommand, sent: SentMoves): WireMessage[] {
  const fields = command.op === MESSAGE.RESTORE_GANTRY_STATE ? { nest: nestPlates(command.args?.nest) } : {};
  sent.note(stableMessageId(command.cmdId, command.op), command.cmdId);
  return [requestMessage(root, timezone, ident, command.op, command, fields)];
}

/**
 * The gantry's commands on the wire: a handoff's dispatch as one
 * `schedule_gantry`, and a state request or restore as itself.
 */
export function encodeMove(root: string, timezone: string, ident: MachineIdent, command: SpecCommand, sent: SentMoves): WireMessage[] {
  if (command.op === MESSAGE.REQUEST_GANTRY_STATE || command.op === MESSAGE.RESTORE_GANTRY_STATE) return stateRequest(root, timezone, ident, command, sent);
  if (command.op !== Machines.OP.DISPATCH) return [];
  const fields = moveFields(command);
  if (!fields) return [];
  sent.note(fields.action_id, command.cmdId);
  if (fields.action_type === ACTION_TYPE.LOAD) sent.noteLoad(fields.action_id);
  else sent.noteJob(fields.process_job_id, fields.action_id);
  sent.note(stableMessageId(command.cmdId, MESSAGE.SCHEDULE_GANTRY), command.cmdId);
  return [commandMessage(root, timezone, ident, MESSAGE.SCHEDULE_GANTRY, command, { ...fields })];
}
