import type { ConveyorPublish } from '../../brokers/conveyor';
import { trialTopic, type TrialProgram } from '../../trials';

let floor: { siteId: string; publish: ConveyorPublish } | undefined;

/** The mock floor the site plays: trials publish their programs to its machines here. */
export function configureTrials(settings: { siteId: string; publish: ConveyorPublish }): void {
  floor = settings;
}

function floorOf(): { siteId: string; publish: ConveyorPublish } {
  if (!floor) throw new Error('trials run on the mock floor: set SITE_FLOOR and MACHINE_MQTT_URL');
  return floor;
}

/** Whether the site plays the mock floor, so a trial can run. */
export async function checkTrialFloor(): Promise<string> {
  return floorOf().siteId;
}

/** Retain the program where the mock machines read it. */
export async function publishProgram(program: TrialProgram): Promise<void> {
  const { siteId, publish } = floorOf();
  await publish(trialTopic(siteId, program.salesOrderId), JSON.stringify(program), true);
}

/** Clear the retained program once the trial is over. */
export async function clearProgram(salesOrderId: string): Promise<void> {
  const { siteId, publish } = floorOf();
  await publish(trialTopic(siteId, salesOrderId), '', true);
}
