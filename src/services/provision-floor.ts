import type { MachineRequest } from '../floor/machine-request';
import { tutorialMachines } from '../floor/tutorial-floor';
import { FLOOR, type FloorName } from '../modules/constants';

const FLOORS: Record<FloorName, MachineRequest[]> = { [FLOOR.TUTORIAL]: tutorialMachines };

/** Runs the provisioning of one machine and names it. */
export type ProvisionRun = (machine: MachineRequest) => Promise<{ machineId: string }>;

/** The machines of a named floor. */
export function floorMachines(floor: FloorName): MachineRequest[] {
  const machines = FLOORS[floor];
  if (!machines) throw new Error(`no floor is named "${floor}"`);
  return machines;
}

/** Provision each machine, one at a time, and name them in order. A machine already on the floor keeps its twin. */
export async function provisionFloor(machines: MachineRequest[], run: ProvisionRun): Promise<string[]> {
  const provisioned: string[] = [];
  for (const machine of machines) provisioned.push((await run(machine)).machineId);
  return provisioned;
}
