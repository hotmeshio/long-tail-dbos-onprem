import { createHash, randomUUID } from 'node:crypto';

import { Machines, type FleetDef } from '@hotmeshio/long-tail';

import { Floor } from '../../mock/floor';
import { MockStation, type StationSettings } from '../../mock/machines/station';
import { encodeCommand } from '../../src/fleets/spec/encode';
import { ACK_RESULT, MESSAGE, PROCESSING_MODE, SPEC_CHANNEL, linesOf, parseSpecTopic, wireIdent } from '../../src/fleets/spec';
import type { Artifact, JobBody } from '../../src/fleets/station/job';
import { conveyorTopic } from '../../src/floor/conveyor';
import { tutorialFloor } from '../../src/floor/tutorial-floor';
import { STATION_FLEET, type FleetId } from '../../src/modules/constants';

export const STATION_TOPIC_ROOT = 'hike/v1';
export const SITE_ID = 'site-1';
export const TIMEZONE = 'America/Chicago';
const OBSERVER = 'test-observer';

export interface SpecEvent { stationId: string; direction: string; channel: string; body: Record<string, any>; retained: boolean }

/** One fleet of the tutorial floor. */
export function floorFleet(fleetId: FleetId): FleetDef {
  const machines = tutorialFloor.filter((each) => each.fleetId === fleetId).map((each) => ({ ...each.machine }));
  return { siteId: SITE_ID, fleetId, machines };
}

/** A machine as the site's codec names it on the wire, under its production line. */
export const wireIdentOf = (fleet: FleetDef, machineId: string) => wireIdent(linesOf(fleet), Machines.identOf(fleet, machineId));

/** A file on the share and the artifact that names it. */
export function shareFile(name: string, content: string, orderId = 'A-1042'): { artifact: Artifact; content: Buffer } {
  const data = Buffer.from(content);
  return {
    content: data,
    artifact: {
      artifact_id: `${orderId}-${name}`,
      file_path: `\\\\site-1\\manufacturing\\esc-1\\${name}`,
      sha256: createHash('sha256').update(data).digest('hex'),
      content_type: 'application/json',
      size_bytes: data.length,
      product_id: orderId,
    },
  };
}

/** The PROCESS job for one carrier and order. */
export function processJobFor(carrierId: string, orderId = 'A-1042', overrides: Partial<JobBody> = {}): JobBody {
  return {
    process_job_id: `pj-${orderId}-3-trimming`,
    process_type: 'trimming',
    recipe: { recipe_id: 'REC-TRIM-STD', recipe_version: '1', artifacts: [], process_parameters: { bevel: 'V' } },
    processing_mode: PROCESSING_MODE.PROCESS,
    units: [{ product_id: orderId, work_order_id: 'esc-1', carrier_id: carrierId, nest_id: 'nest-01', process_parameters: {} }],
    ...overrides,
  };
}

/** The mock stations on one in-memory broker and one conveyor, with an observer that hears the line. */
export function makeStationHarness(
  settings: Partial<StationSettings> & { glue?: false; rejectAreas?: string[] } = {},
  perMachine: Record<string, Partial<StationSettings>> = {},
  files: Record<string, Buffer> = {},
) {
  const broker = new Machines.MemoryBroker();
  // A station named in rejectAreas has a reject area; the floor gives none
  const withReject = (def: FleetDef['machines'][number]) => (settings.rejectAreas?.includes(def.machineId) ? { ...def, attributes: { ...def.attributes, rejectArea: true } } : def);
  const fleets = Object.values(STATION_FLEET).map(floorFleet).map((fleet) => ({ ...fleet, machines: fleet.machines.map(withReject) }));
  const fleetOf = (stationId: string) => fleets.find((each) => each.machines.some((m) => m.machineId === stationId))!;
  const machines = fleets.flatMap((each) => each.machines.map((def) => ({ def, fleet: each })));
  const floor = new Floor();
  const readFile = async (path: string) => {
    const content = files[path];
    if (!content) throw new Error(`no such file ${path}`);
    return content;
  };
  const stations = new Map(machines.map(({ def, fleet }) => [def.machineId, new MockStation(def, fleet, new Machines.MemoryMachineLink(broker), {
    topicRoot: STATION_TOPIC_ROOT, timezone: TIMEZONE, cycleMs: 2, heartbeats: false, readFile, ...settings, ...perMachine[def.machineId],
  }, floor)]));
  const stationOf = new Map(machines.map(({ def }) => [def.address ?? def.machineId, def.machineId]));
  const heard: SpecEvent[] = [];
  broker.connect(OBSERVER);
  broker.subscribe(OBSERVER, `${STATION_TOPIC_ROOT}/${SITE_ID}/+/#`, (msg) => {
    const at = parseSpecTopic(STATION_TOPIC_ROOT, msg.topic);
    if (!at || !msg.payload) return;
    const body = JSON.parse(msg.payload);
    const stationId = stationOf.get(at.address) ?? at.address;
    heard.push({ stationId, direction: at.direction, channel: at.channel, body, retained: Boolean(msg.retained) });
    // The site accepts every liner a station loads, as it does a registered one
    if (body.message_name === MESSAGE.INPUT_MATERIAL_RECEIVED && settings.glue !== false) acceptLoad(stationId, body);
  });
  function acceptLoad(stationId: string, load: Record<string, any>): void {
    const args = { responding_to_uuid: load.message_id, carrier_id: load.carrier_id, location_id: load.location_id, result: ACK_RESULT.ACCEPTED, valid_until: '2099-01-01T00:00:00.000Z' };
    const [wire] = encodeCommand(STATION_TOPIC_ROOT, TIMEZONE, wireIdentOf(fleetOf(stationId), stationId), { cmdId: randomUUID(), op: MESSAGE.INPUT_MATERIAL_RECEIVED_ACK, args });
    broker.publish(wire.topic, wire.payload);
  }
  const events = (stationId: string, name?: string) => heard
    .filter((msg) => msg.stationId === stationId && msg.channel === SPEC_CHANNEL.EVENTS && (!name || msg.body.message_name === name))
    .map((msg) => msg.body);
  const settle = async (): Promise<void> => {
    for (let pass = 0; pass < 4; pass++) {
      await new Promise<void>((done) => setImmediate(done));
      for (const each of stations.values()) await each.idle();
    }
    await new Promise<void>((done) => setImmediate(done));
  };
  /** Send a job to a station as the site's codec writes it; returns its message. */
  const sendJob = (stationId: string, job: JobBody, cmdId: string = randomUUID(), retry = false): Record<string, any> => {
    const ident = wireIdentOf(fleetOf(stationId), stationId);
    const [wire] = encodeCommand(STATION_TOPIC_ROOT, TIMEZONE, ident, { cmdId, op: MESSAGE.PROCESS_JOB_CREATE, args: { ...job }, retry });
    broker.publish(wire.topic, wire.payload);
    return JSON.parse(wire.payload);
  };

  /** The conveyor brings a carrier to a station's entry, as the site's conveyor broker says, with the unit it carries when given. */
  const arrive = (process: string, carrierId: string, needId = `need-${carrierId}`, unit: { unitId?: string; attempt?: number } = {}): void => {
    broker.publish(conveyorTopic(SITE_ID, process), JSON.stringify({ carrierId, needId, ...unit }));
  };

  return {
    broker, fleets, fleetOf, floor, heard, settle, events, sendJob, arrive,
    station: (stationId: string) => stations.get(stationId)!,
    start: async () => { for (const each of stations.values()) await each.start(); },
    stop: async () => { for (const each of stations.values()) await each.stop(); },
    /** Answer a station's latest entry scan with a job, then let it run. */
    async answer(stationId: string, job: Partial<JobBody> & { orderId?: string } = {}): Promise<Record<string, any>> {
      const scan = events(stationId, MESSAGE.PRODUCT_ENTRY_SCAN).at(-1);
      if (!scan) throw new Error(`${stationId} has scanned nothing`);
      const { orderId, ...overrides } = job;
      const sent = sendJob(stationId, processJobFor(scan.carrier_id, orderId, overrides));
      await settle();
      return sent;
    },
    /** The names of the events a station has sent, in order. */
    names: (stationId: string) => events(stationId).map((body) => body.message_name),
    telemetry: (stationId: string) => heard.filter((msg) => msg.stationId === stationId && msg.channel === SPEC_CHANNEL.TELEMETRY),
  };
}

export type StationHarness = ReturnType<typeof makeStationHarness>;
