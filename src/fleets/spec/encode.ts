import type { MachineIdent } from '@hotmeshio/long-tail';

import { siteMessage, stableMessageId, type SpecScope } from './envelope';
import { MESSAGE, SPEC_CHANNEL } from './protocol';
import { specTopic } from './topics';

export interface SpecCommand { cmdId: string; op: string; args?: Record<string, unknown>; attempt?: number; retry?: boolean; issuedAt?: string }
export interface WireMessage { topic: string; payload: string }

const scopeOf = (ident: MachineIdent, timezone: string): SpecScope =>
  ({ siteId: ident.siteId, lineId: ident.lineId, machineId: ident.address ?? ident.machineId, timezone });

const commandsTopic = (root: string, ident: MachineIdent) =>
  specTopic(root, { siteId: ident.siteId, lineId: ident.lineId, address: ident.address ?? ident.machineId }, SPEC_CHANNEL.COMMANDS);

/** How many times a command was sent before this attempt. */
const resends = (command: SpecCommand) => (command.attempt && command.attempt > 1 ? command.attempt - 1 : command.retry ? 1 : 0);

/**
 * A `process_job_create` for one command. Its message id comes from the command
 * id, so a resend keeps it and counts itself in `retry`.
 */
export function jobMessage(root: string, timezone: string, ident: MachineIdent, command: SpecCommand, fields: Record<string, unknown>): WireMessage {
  const at = command.issuedAt ? new Date(command.issuedAt) : new Date();
  const stamp = { messageId: stableMessageId(command.cmdId, MESSAGE.PROCESS_JOB_CREATE), at, retry: resends(command) };
  const message = siteMessage(MESSAGE.PROCESS_JOB_CREATE, scopeOf(ident, timezone), stamp, { command_id: command.cmdId, ...fields });
  return { topic: commandsTopic(root, ident), payload: JSON.stringify(message) };
}

/** The job that answers a carrier's entry scan: the row op's args, as `process_job_create`. */
export function encodeCommand(root: string, timezone: string, ident: MachineIdent, command: SpecCommand): WireMessage[] {
  if (command.op !== MESSAGE.PROCESS_JOB_CREATE) return [];
  return [jobMessage(root, timezone, ident, command, command.args ?? {})];
}

/**
 * One `event_receipt` per event the site has saved: it answers the event's
 * `message_id` and copies the attempt it saw into `retry_attempt_no`.
 */
export function encodeReceipts(
  root: string, timezone: string, ident: MachineIdent, messageIds: string[], now = new Date(), retryOf: (id: string) => number = () => 0,
): WireMessage[] {
  return messageIds.map((id) => {
    const stamp = { messageId: stableMessageId(id, MESSAGE.EVENT_RECEIPT), at: now, respondingTo: id };
    const message = siteMessage(MESSAGE.EVENT_RECEIPT, scopeOf(ident, timezone), stamp, { retry_attempt_no: retryOf(id), committed_at: now.toISOString() });
    return { topic: commandsTopic(root, ident), payload: JSON.stringify(message) };
  });
}
