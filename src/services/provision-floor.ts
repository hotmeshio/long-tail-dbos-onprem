import { readFloorFile } from '../floor/floor-file';
import type { MachineRequest } from '../floor/machine-request';
import { tutorialMachines } from '../floor/tutorial-floor';
import { FLOOR, type FloorName } from '../modules/constants';

/** Runs the provisioning of one machine and names it. */
export type ProvisionRun = (machine: MachineRequest) => Promise<{ machineId: string }>;

/** The machines of a named floor: the tutorial's, or those a file declares for this site. */
export function floorMachines(floor: FloorName, siteId: string, file?: string): MachineRequest[] {
  if (floor === FLOOR.TUTORIAL) return tutorialMachines;
  if (floor === FLOOR.FILE && file) return readFloorFile(file, siteId);
  throw new Error(floor === FLOOR.FILE ? 'SITE_FLOOR=file needs SITE_FLOOR_FILE' : `no floor is named "${floor}"`);
}

/** Provision each machine, one at a time, and name them in order. A machine whose twin is running keeps it. */
export async function provisionFloor(machines: MachineRequest[], run: ProvisionRun): Promise<string[]> {
  const provisioned: string[] = [];
  for (const machine of machines) provisioned.push((await run(machine)).machineId);
  return provisioned;
}
