/**
 * The printers' connector. A Bambu printer hosts its own MQTT broker, and
 * NATS, the site broker, does not dial out, so the printer fleet's codec
 * declares each printer as a bridged device. The fleet's leader carries each
 * printer's report onto the site and the site's requests to the printer, and
 * keeps `.../bridge` (1 or 0) for whether the printer answers. When the leader
 * moves to another node, so do the printers' sessions.
 *
 *   device/<serial>/report    →   {root}/{site}/{fleet}/<serial>/report
 *   device/<serial>/request   ←   {root}/{site}/{fleet}/<serial>/request
 *                                 {root}/{site}/{fleet}/<serial>/bridge   (retained)
 */

import { Machines, type FleetDef } from '@hotmeshio/long-tail';

import { printerBroker } from '../../../floor/printer-access';
import { log } from '../../../lib/logger';
import { LOG_EVENTS } from '../../../modules/constants';
import { BAMBU_CHANNEL, PRINTER_COMMAND, deviceTopic } from './protocol';

type Env = Record<string, string | undefined>;
type BridgedDevice = Machines.BridgedDevice;

/** The id a pushall asks under when the bridge reaches a printer; the full report it answers is a snapshot. */
const BRIDGE_SEQUENCE = 'bridge';

/** Every printer in the fleet the site can log in to, as a device its broker bridges; a printer it cannot reach is left out and logged. */
export function bridgedPrinters(root: string, fleet: FleetDef, env: Env = process.env): BridgedDevice[] {
  const devices: BridgedDevice[] = [];
  for (const machine of fleet.machines) {
    const serial = machine.address ?? machine.machineId;
    const ident = Machines.identOf(fleet, machine.machineId);
    const site = (channel: string) => Machines.machineTopic(root, ident, channel);
    let remote: Machines.MqttEndpoint;
    try {
      remote = printerBroker(machine.machineId, env);
    } catch (err) {
      log(LOG_EVENTS.PRINTER_UNREACHABLE, { machineId: machine.machineId, reason: (err as Error).message });
      continue;
    }
    devices.push({
      key: serial,
      remote,
      inbound: [{ remote: deviceTopic(serial, BAMBU_CHANNEL.REPORT), local: site(BAMBU_CHANNEL.REPORT) }],
      outbound: [{ local: site(BAMBU_CHANNEL.REQUEST), remote: deviceTopic(serial, BAMBU_CHANNEL.REQUEST) }],
      presence: site(BAMBU_CHANNEL.BRIDGE),
      // A printer keeps no retained state: ask it for every field once its broker answers.
      onUp: (send) => send(deviceTopic(serial, BAMBU_CHANNEL.REQUEST), JSON.stringify({ pushing: { sequence_id: BRIDGE_SEQUENCE, command: PRINTER_COMMAND.PUSH_ALL } })),
    });
  }
  return devices;
}
