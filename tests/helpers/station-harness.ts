import { randomUUID } from 'node:crypto';

import { Machines, type FleetDef } from '@hotmeshio/long-tail';

import { Floor } from '../../mock/floor';
import type { MockMachine } from '../../mock/machines/machine';
import { MockStation, type StationSettings } from '../../mock/machines/station';
import { tutorialFloor } from '../../src/floor/tutorial-floor';
import { FLEET, STATION_MESSAGE, STATION_STATUS, type FleetId } from '../../src/modules/constants';

export const STATION_TOPIC_ROOT = 'line/v1';
export const SITE_ID = 'site-1';
const OBSERVER = 'test-observer';

export interface StationEvent { machineId: string; channel: string; body: Record<string, any> }

/** One fleet of the tutorial floor. */
export function floorFleet(fleetId: FleetId): FleetDef {
  const machines = tutorialFloor.filter((each) => each.fleetId === fleetId).map((each) => ({ ...each.machine }));
  return { siteId: SITE_ID, fleetId, machines };
}

/** The args of an answer that accepts a plate for one order. */
export function jobAnswer(orderId = 'A-1042', overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { status: STATION_STATUS.ACCEPTED, orderId, units: [{ unitId: orderId }], ...overrides };
}

/** The mock stations on one in-memory broker and one conveyor, with an observer that hears the fleet. */
export function makeStationHarness(settings: Partial<StationSettings> = {}, perMachine: Record<string, Partial<StationSettings>> = {}) {
  const broker = new Machines.MemoryBroker();
  const fleet = floorFleet(FLEET.STATIONS);
  const floor = new Floor();
  const stations = new Map(fleet.machines.map((def) => [def.machineId, new MockStation(def, fleet, new Machines.MemoryMachineLink(broker), {
    topicRoot: STATION_TOPIC_ROOT, cycleMs: 2, heartbeats: false, ...settings, ...perMachine[def.machineId],
  }, floor)]));
  const station = (machineId: string): MockStation => {
    const found = stations.get(machineId);
    if (!found) throw new Error(`no station ${machineId}`);
    return found;
  };
  const topic = (machine: MockMachine, channel: string) => Machines.machineTopic(STATION_TOPIC_ROOT, machine.ident, channel);
  const heard: StationEvent[] = [];
  broker.connect(OBSERVER);
  broker.subscribe(OBSERVER, Machines.lineFilter(STATION_TOPIC_ROOT, fleet.siteId, fleet.fleetId), (msg) => {
    const envelope = JSON.parse(msg.payload);
    const channel = msg.topic.slice(topic(station(envelope.source.machine), '').length);
    if (channel !== Machines.CHANNEL.CMD) heard.push({ machineId: envelope.source.machine, channel, body: envelope.body });
  });
  const on = (machineId: string, channel: string) => heard.filter((msg) => msg.machineId === machineId && msg.channel === channel).map((msg) => msg.body);
  const reports = (machineId: string, name: string) => on(machineId, `${Machines.CHANNEL.REPORT}/${name}`);
  const settle = async (): Promise<void> => {
    for (let pass = 0; pass < 4; pass++) {
      await new Promise<void>((done) => setImmediate(done));
      for (const each of stations.values()) await each.idle();
    }
    await new Promise<void>((done) => setImmediate(done));
  };
  /** Publish one command to a station; returns its cmdId. */
  const send = (machineId: string, op: string, args: Record<string, unknown> = {}, extra: Record<string, unknown> = {}, cmdId: string = randomUUID()): string => {
    const target = station(machineId);
    broker.publish(topic(target, Machines.CHANNEL.CMD), JSON.stringify(Machines.buildEnvelope(target.ident, { cmdId, op, args, ...extra })));
    return cmdId;
  };

  return {
    broker, fleet, floor, heard, station, settle, send, reports,
    start: async () => { for (const each of stations.values()) await each.start(); },
    stop: async () => { for (const each of stations.values()) await each.stop(); },
    /** Answer a station's latest entry scan the way the gateway does, then let it run. */
    async answer(machineId: string, args: Record<string, unknown> = jobAnswer()): Promise<void> {
      const scan = reports(machineId, STATION_MESSAGE.ENTRY_SCAN).at(-1);
      if (!scan) throw new Error(`${machineId} has scanned nothing`);
      send(machineId, STATION_MESSAGE.JOB_CREATE, args, { respondingTo: scan.ref });
      await settle();
    },
    /** The names of the reports a station has sent, in order. */
    reported: (machineId: string) => heard
      .filter((msg) => msg.machineId === machineId && msg.channel.startsWith(`${Machines.CHANNEL.REPORT}/`))
      .map((msg) => msg.channel.slice(Machines.CHANNEL.REPORT.length + 1)),
    alarms: (machineId: string, alarmId: string) => on(machineId, `${Machines.CHANNEL.ALARM}/${alarmId}`),
    replies: (machineId: string) => on(machineId, Machines.CHANNEL.REPLY),
    retained(machineId: string, channel: string): Record<string, any> | undefined {
      const [msg] = broker.retained(topic(station(machineId), channel));
      return msg ? JSON.parse(msg.payload).body : undefined;
    },
  };
}

export type StationHarness = ReturnType<typeof makeStationHarness>;
