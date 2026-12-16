import { conditional } from '@hotmeshio/long-tail-dbos';

import * as fleetActivities from '../../activities/machines/fleet';
import { changesAnything, settingsChange, settingsOf, type MachineSettings } from '../../config/machine-settings';
import { proxySteps } from '../../lib/durable';
import type { FleetId } from '../../modules/constants';
import { crossesLines } from '../../modules/manual-line';

const { changeMachine, readMachine } = proxySteps(fleetActivities);

/** How many times one visit asks again after the fleet refuses a sign-back. */
const SIGN_BACK_ASKS = 5;

/** The servicing row, given what the person is asked with: their earlier answers and the fleet's reason, after a refusal. */
export type ServiceRow = (ask: { defaults: Record<string, unknown>; refusal: string | null }) => Parameters<typeof conditional>[1];

/** A machine signed back: what the person said, and the change their settings made, if any. */
export interface SignedBack<A> {
  answer: A & MachineSettings;
  change: ReturnType<typeof settingsChange>;
}

/**
 * Ask a person to sign a machine back from servicing, with its settings as the registry
 * holds them filled in. Settings that changed are written to the registry before the
 * machine carries on; a change the fleet refuses, such as a position already taken on
 * the line, is asked again with the reason and the person's answers kept. A move between
 * the automated and the manual line is refused the same way. Null when the row is
 * cancelled, false when it times out or the fleet keeps refusing.
 */
export async function signBack<A extends object>(
  key: string, fleetId: FleetId, machineId: string, extraDefaults: Record<string, unknown>, row: ServiceRow,
): Promise<SignedBack<A> | null | false> {
  // 1. Its settings as they stand
  const stored = await readMachine(fleetId, machineId);
  const before = stored ? settingsOf(fleetId, stored) : {};
  let defaults: Record<string, unknown> = { ...before, ...extraDefaults };
  let refusal: string | null = null;

  for (let ask = 0; ask < SIGN_BACK_ASKS; ask++) {
    // 2. The person signs it back
    const askKey = ask ? `${key}-ask-${ask}` : key;
    const answer = await conditional<A & MachineSettings>(askKey, { ...row({ defaults, refusal }), signalKey: askKey });
    if (answer === null) return null;
    if (!answer) return false;

    // 3. The settings that changed go to the registry
    const change = settingsChange(fleetId, before, answer);
    if (!changesAnything(change)) return { answer, change };
    if (change.line !== undefined && crossesLines(before.line, change.line ?? undefined)) {
      refusal = `${machineId} stays on ${before.line}: the automated and manual lines never share a machine`;
      defaults = { ...(answer as Record<string, unknown>), line: before.line };
      continue;
    }
    const outcome = await changeMachine(fleetId, machineId, change);
    if (outcome.ok) return { answer, change };
    refusal = outcome.refusal;
    defaults = { ...(answer as Record<string, unknown>) };
  }
  return false;
}
