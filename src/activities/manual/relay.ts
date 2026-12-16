import { createClient } from '@hotmeshio/long-tail';

import { workflowBotId } from '../../config/workflow-bot';

/** How often, a second apart, a relay looks for a printer's row it expects to be open. */
const RELAY_TRIES = 10;
const RELAY_WAIT_MS = 1_000;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Hand the harvester's answer for one printer to the row the printer holds
 * its frame on. The printer opens that row as its print ends, so a relay
 * looks again for a few seconds before it gives up. False when no pending row
 * carries the key.
 */
export async function relayHandPick(signalKey: string, payload: Record<string, unknown>): Promise<boolean> {
  const lt = createClient({ auth: { userId: await workflowBotId() } });
  for (let tries = 1; tries <= RELAY_TRIES; tries++) {
    const result = await lt.escalations.resolveBySignalKey({ signalKey, resolverPayload: payload });
    if (result.status < 400) return true;
    if (tries < RELAY_TRIES) await pause(RELAY_WAIT_MS);
  }
  return false;
}
