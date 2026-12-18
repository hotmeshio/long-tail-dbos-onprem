import { Machines, type MachineIdent } from '@hotmeshio/long-tail';

import { GANTRY_MOVE, GANTRY_RECIPE } from '../../modules/constants';
import { MESSAGE, PROCESSING_MODE, jobMessage, stableMessageId, type SpecCommand, type WireMessage } from '../spec';
import { GANTRY_NEST } from './catalog';

/** The process type a gantry action runs as: an agreed extension of the spec's list. */
export const PLATE_TRANSFER = 'plate_transfer';

/** What the gantry is told in one action, beyond its envelope, `retry` and `command_id`. */
export interface MoveFields {
  process_job_id: string;
  process_type: string;
  processing_mode: string;
  recipe: {
    recipe_id: string;
    recipe_version: string;
    /** The action, the printer it is for, and the one plate type this gantry handles. */
    process_parameters: { action: string; target_machine_id: string; printer_position: number | null; plate_type: string | null };
    artifacts: never[];
  };
  /** One unit: the printed plate to pick (its expected id), or for a load the job itself with no plate. */
  units: Array<{ product_id: string; work_order_id: string; carrier_id: string | null; nest_id: string }>;
}

/** The commands sent to the gantry, by message id, so an acknowledgement that names only the message finds its command. */
export class SentMoves {
  private readonly byMessage = new Map<string, string>();

  constructor(private readonly limit = 500) {}

  note(messageId: string, cmdId: string): void {
    this.byMessage.set(messageId, cmdId);
    if (this.byMessage.size > this.limit) this.byMessage.delete(this.byMessage.keys().next().value as string);
  }

  cmdOf(messageId: unknown): string | undefined {
    return typeof messageId === 'string' ? this.byMessage.get(messageId) : undefined;
  }
}

/** The action a gantry handoff asks for, from the dispatch the gateway built out of it. Null when it names no printer. */
export function moveFields(command: SpecCommand): MoveFields | null {
  const args = (command.args ?? {}) as Record<string, any>;
  const parameters = (args.parameters ?? {}) as Record<string, unknown>;
  const unit = Array.isArray(args.units) ? args.units[0] : null;
  const action = String(parameters.action ?? GANTRY_MOVE.UNLOAD);
  const target = parameters.targetMachineId;
  if (typeof target !== 'string' || !target || !args.jobId) return null;
  const jobId = String(args.jobId);
  const load = action === GANTRY_MOVE.LOAD;
  const productId = load ? jobId : String(unit?.unitId ?? jobId);
  return {
    process_job_id: jobId,
    process_type: PLATE_TRANSFER,
    processing_mode: PROCESSING_MODE.PROCESS,
    recipe: {
      recipe_id: String(args.recipe?.id ?? GANTRY_RECIPE),
      recipe_version: String(args.recipe?.version ?? '1'),
      process_parameters: {
        action, target_machine_id: target,
        printer_position: typeof parameters.printerPosition === 'number' ? parameters.printerPosition : null,
        plate_type: typeof parameters.plateType === 'string' ? parameters.plateType : null,
      },
      artifacts: [],
    },
    units: [{ product_id: productId, work_order_id: String(args.orderRef ?? productId), carrier_id: load ? null : unit?.carrierId ?? null, nest_id: GANTRY_NEST }],
  };
}

/** A gantry handoff's dispatch, as one `process_job_create`; the gantry is sent nothing else. */
export function encodeMove(root: string, timezone: string, ident: MachineIdent, command: SpecCommand, sent: SentMoves): WireMessage[] {
  if (command.op !== Machines.OP.DISPATCH) return [];
  const fields = moveFields(command);
  if (!fields) return [];
  sent.note(stableMessageId(command.cmdId, MESSAGE.PROCESS_JOB_CREATE), command.cmdId);
  return [jobMessage(root, timezone, ident, command, { ...fields })];
}
