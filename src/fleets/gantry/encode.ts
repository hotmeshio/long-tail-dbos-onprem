import { Machines, type MachineIdent } from '@hotmeshio/long-tail';

import { GANTRY_MOVE } from '../../modules/constants';
import { MESSAGE, jobMessage, stableMessageId, type SpecCommand, type WireMessage } from '../spec';

/** The process type a gantry action runs as. */
export const PLATE_TRANSFER = 'plate_transfer';

/** What the gantry is told in one action, beyond its envelope and `command_id`. */
export interface MoveFields {
  process_job_id: string;
  process_type: string;
  action: string;
  target_machine_id: string;
  plate_type: string | null;
  product_id: string | null;
  expected_carrier_id: string | null;
  expires_at: string | null;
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
  const action = String(parameters.action ?? GANTRY_MOVE.SWAP);
  const target = parameters.targetMachineId;
  if (typeof target !== 'string' || !target || !args.jobId) return null;
  return {
    process_job_id: String(args.jobId),
    process_type: PLATE_TRANSFER,
    action,
    target_machine_id: target,
    plate_type: typeof parameters.plateType === 'string' ? parameters.plateType : null,
    product_id: action === GANTRY_MOVE.LOAD ? null : unit?.unitId ?? null,
    expected_carrier_id: action === GANTRY_MOVE.LOAD ? null : unit?.carrierId ?? null,
    expires_at: typeof args.expiresAt === 'string' ? args.expiresAt : null,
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
