import type { Liner, LinerRequest } from '../activities/materials/glue';
import { glueLinerOf, profileOf } from '../fleets/station/catalog';
import type { FloorMachine } from '../floor/tutorial-floor';

/** How long the mock floor's liners stay good from each start. */
const MOCK_LINER_DAYS = 30;
const DAY_MS = 86_400_000;

/**
 * Stand in for the glue prep station on the mock floor: each station that
 * glues gets its liner registered at start, good for 30 days, so its load is
 * accepted. Returns the liners registered.
 */
export async function registerFloorLiners(floor: FloorMachine[], register: (request: LinerRequest) => Promise<Liner>, now = new Date()): Promise<string[]> {
  const liners: string[] = [];
  for (const { machine } of floor) {
    const glue = profileOf(machine.process).glue;
    if (!glue) continue;
    const linerId = glueLinerOf(machine.machineId);
    await register({ linerId, lotNumber: glue.lot, mixedAt: now.toISOString(), validUntil: new Date(now.getTime() + MOCK_LINER_DAYS * DAY_MS).toISOString() });
    liners.push(linerId);
  }
  return liners;
}
