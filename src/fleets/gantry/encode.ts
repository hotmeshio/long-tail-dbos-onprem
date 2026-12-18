import { Machines, type MachineIdent } from '@hotmeshio/long-tail';

import { GANTRY_MOVE } from '../../modules/constants';
import { MESSAGE, commandMessage, stableMessageId, type SpecCommand, type WireMessage } from '../spec';

/** The action types `schedule_gantry` takes, lower case as the spec writes them. */
export const ACTION_TYPE = { LOAD: 'load', UNLOAD: 'unload', SWAP: 'swap' } as const;

/** What the gantry is told in one `schedule_gantry`, beyond its envelope and `retry`. */
export interface MoveFields {
  /** The action's id: the handoff's job id, which every report of the action echoes. */
  action_id: string;
  /** The finished print an unload clears; for a load, the plating need it fills. */
  process_job_id: string;
  printer_id: string;
  /** Where the printer is installed; the gantry routes by it. */
  printer_location: string;
  action_type: string;
  plate_type: string | null;
  /** The plate expected on the bed for an unload; null for a load, so the gantry picks the blank. */
  carrier_id: string | null;
  /** Unload only: the gantry seats a blank in the same visit. Always true; the site never asks for a bare bed. */
  allow_swap?: boolean;
}

/** The commands sent to the gantry, by `action_id` and by message id, so its acknowledgement finds the gateway's command. */
export class SentMoves {
  private readonly byKey = new Map<string, string>();
  private readonly loads = new Set<string>();

  constructor(private readonly limit = 1000) {}

  note(key: string, cmdId: string): void {
    this.byKey.set(key, cmdId);
    if (this.byKey.size > this.limit) this.byKey.delete(this.byKey.keys().next().value as string);
  }

  cmdOf(key: unknown): string | undefined {
    return typeof key === 'string' ? this.byKey.get(key) : undefined;
  }

  /** An action that seats a plate on a bare bed: its placement scan is its only report. */
  noteLoad(actionId: string): void {
    this.loads.add(actionId);
    if (this.loads.size > this.limit) this.loads.delete(this.loads.values().next().value as string);
  }

  isLoad(actionId: unknown): boolean {
    return typeof actionId === 'string' && this.loads.has(actionId);
  }
}

const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

/** The action a gantry handoff asks for, from the dispatch the gateway built out of it. Null when it names no printer. */
export function moveFields(command: SpecCommand): MoveFields | null {
  const args = (command.args ?? {}) as Record<string, any>;
  const parameters = (args.parameters ?? {}) as Record<string, unknown>;
  const unit = Array.isArray(args.units) ? args.units[0] : null;
  const location = text(parameters.printerLocation);
  const printerId = text(parameters.printerId);
  if (!location || !printerId || !args.jobId) return null;
  const actionId = String(args.jobId);
  const load = parameters.action === GANTRY_MOVE.LOAD;
  return {
    action_id: actionId,
    process_job_id: text(parameters.printJobId) ?? actionId,
    printer_id: printerId,
    printer_location: location,
    action_type: load ? ACTION_TYPE.LOAD : ACTION_TYPE.UNLOAD,
    plate_type: text(parameters.plateType),
    carrier_id: load ? null : text(unit?.carrierId),
    ...(load ? {} : { allow_swap: true }),
  };
}

/** A gantry handoff's dispatch, as one `schedule_gantry`; the gantry is sent nothing else. */
export function encodeMove(root: string, timezone: string, ident: MachineIdent, command: SpecCommand, sent: SentMoves): WireMessage[] {
  if (command.op !== Machines.OP.DISPATCH) return [];
  const fields = moveFields(command);
  if (!fields) return [];
  sent.note(fields.action_id, command.cmdId);
  if (fields.action_type === ACTION_TYPE.LOAD) sent.noteLoad(fields.action_id);
  sent.note(stableMessageId(command.cmdId, MESSAGE.SCHEDULE_GANTRY), command.cmdId);
  return [commandMessage(root, timezone, ident, MESSAGE.SCHEDULE_GANTRY, command, { ...fields })];
}
