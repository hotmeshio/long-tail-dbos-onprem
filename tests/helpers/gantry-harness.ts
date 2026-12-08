import { Machines } from '@hotmeshio/long-tail';

import { Floor } from '../../mock/floor';
import { MockGantry, type GantrySettings } from '../../mock/machines/gantry';
import { FLEET, GANTRY_READY_REPORT, GANTRY_REPORT, PROCESS } from '../../src/modules/constants';
import { spyOnLog } from './log-spy';
import { floorFleet } from './station-harness';

const { CHANNEL } = Machines;
const ROOT = 'line/v1';

/** A mock gantry on an in-memory broker, with everything it publishes kept in order. */
export async function makeGantryHarness(settings: Partial<GantrySettings> = {}) {
  const logged = spyOnLog();
  const broker = new Machines.MemoryBroker();
  const fleet = floorFleet(FLEET.GANTRY);
  const floor = new Floor();
  const entered: string[] = [];
  floor.join(PROCESS.EDGING, (carrierId) => entered.push(carrierId));
  const gantry = new MockGantry(fleet.machines[0], fleet, new Machines.MemoryMachineLink(broker), {
    topicRoot: ROOT, cycleMs: 2, heartbeats: false, mintPlate: () => 'PL-NEW', ...settings,
  }, floor);
  const heard: Array<{ channel: string; body: Record<string, any> }> = [];
  const topic = (channel: string) => Machines.machineTopic(ROOT, gantry.ident, channel);
  broker.connect('observer');
  broker.subscribe('observer', Machines.lineFilter(ROOT, fleet.siteId, fleet.fleetId), (msg) => {
    heard.push({ channel: msg.topic.slice(topic('').length), body: JSON.parse(msg.payload).body });
  });
  await gantry.start();
  let sent = 0;
  const send = (op: string, args: Record<string, unknown>, cmdId = `c-${sent++}`) => {
    broker.publish(topic(CHANNEL.CMD), JSON.stringify(Machines.buildEnvelope(gantry.ident, { cmdId, op, args })));
    return cmdId;
  };
  const settle = async () => { await new Promise((r) => setTimeout(r, 20)); await gantry.idle(); };
  const replies = () => heard.filter((h) => h.channel === CHANNEL.REPLY).map((h) => h.body);
  const reports = (name: string) => heard.filter((h) => h.channel === `${CHANNEL.REPORT}/${name}`).map((h) => h.body);
  const milestones = () => reports(GANTRY_REPORT);
  const readies = () => reports(GANTRY_READY_REPORT);
  const retained = (channel: string): Record<string, any> | undefined => {
    const [msg] = broker.retained(topic(channel));
    return msg ? JSON.parse(msg.payload).body : undefined;
  };
  return { gantry, heard, entered, logged, send, settle, replies, milestones, readies, retained };
}
