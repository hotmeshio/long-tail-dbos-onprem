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

/** The `action_id` a command carries: a UUID from its command id, the same on every resend. */
export const actionIdOf = (cmdId: string) => stableMessageId(cmdId, 'action');

/**
 * A command message to a machine. Its message id comes from the command id, so
 * a resend keeps it and counts itself in `retry`; `action_id` links the ack and
 * every report to it.
 */
export function commandMessage(root: string, timezone: string, ident: MachineIdent, name: string, command: SpecCommand, fields: Record<string, unknown>): WireMessage {
  const at = command.issuedAt ? new Date(command.issuedAt) : new Date();
  const stamp = { messageId: stableMessageId(command.cmdId, name), at, retry: resends(command) };
  const message = siteMessage(name, scopeOf(ident, timezone), stamp, { action_id: actionIdOf(command.cmdId), ...fields });
  return { topic: commandsTopic(root, ident), payload: JSON.stringify(message) };
}

/** A `process_job_create` for one command. */
export const jobMessage = (root: string, timezone: string, ident: MachineIdent, command: SpecCommand, fields: Record<string, unknown>): WireMessage =>
  commandMessage(root, timezone, ident, MESSAGE.PROCESS_JOB_CREATE, command, fields);

/** The answer to a liner scanned into a bay, as `input_material_received_ack`: it names the load it answers and carries no action. */
export function materialAckMessage(root: string, timezone: string, ident: MachineIdent, command: SpecCommand): WireMessage {
  const { responding_to_uuid: respondingTo, ...fields } = command.args ?? {};
  const at = command.issuedAt ? new Date(command.issuedAt) : new Date();
  const name = MESSAGE.INPUT_MATERIAL_RECEIVED_ACK;
  const stamp = { messageId: stableMessageId(command.cmdId, name), at, retry: resends(command), respondingTo: typeof respondingTo === 'string' ? respondingTo : null };
  return { topic: commandsTopic(root, ident), payload: JSON.stringify(siteMessage(name, scopeOf(ident, timezone), stamp, fields)) };
}

/** A request to a machine that is about no action, such as asking the gantry for its state: no `action_id`, answered by `responding_to_uuid`. */
export function requestMessage(root: string, timezone: string, ident: MachineIdent, name: string, command: SpecCommand, fields: Record<string, unknown>): WireMessage {
  const at = command.issuedAt ? new Date(command.issuedAt) : new Date();
  const stamp = { messageId: stableMessageId(command.cmdId, name), at, retry: resends(command) };
  return { topic: commandsTopic(root, ident), payload: JSON.stringify(siteMessage(name, scopeOf(ident, timezone), stamp, fields)) };
}

/** A station's row op on the wire: the job that answers a carrier's entry scan, or the answer to a material load. */
export function encodeCommand(root: string, timezone: string, ident: MachineIdent, command: SpecCommand): WireMessage[] {
  if (command.op === MESSAGE.INPUT_MATERIAL_RECEIVED_ACK) return [materialAckMessage(root, timezone, ident, command)];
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
