import { randomUUID } from 'node:crypto';

import { Machines } from '@hotmeshio/long-tail';

import { Floor } from '../../mock/floor';
import { MockGantry, type GantrySettings } from '../../mock/machines/gantry';
import { SentMoves, encodeMove } from '../../src/fleets/gantry/encode';
import { subtaskName } from '../../src/fleets/printer/bambu/protocol';
import { cubbyOf, printerLocation, printerUuid } from '../../src/floor/printer-identity';
import { MESSAGE, SPEC_CHANNEL, parseSpecTopic } from '../../src/fleets/spec';
import { FLEET, GANTRY_MOVE, LINE_DEFAULT, PROCESS, type GantryMove } from '../../src/modules/constants';
import { spyOnLog } from './log-spy';
import { SITE_ID, STATION_TOPIC_ROOT, TIMEZONE, floorFleet, wireIdentOf } from './station-harness';

export const GANTRY_TOPIC_ROOT = STATION_TOPIC_ROOT;
const OBSERVER = 'test-observer';

/** What a site asks of the gantry in one action. */
export interface MoveRequest {
  move?: GantryMove;
  printer?: string;
  unitId?: string;
  carrierId?: string | null;
  jobId?: string;
  /** Send the move without the printer's row, column and side. */
  noCubby?: boolean;
}

/** A mock gantry on an in-memory broker, with every spec message it sends kept in order. */
export async function makeGantryHarness(settings: Partial<GantrySettings> = {}) {
  const logged = spyOnLog();
  const broker = new Machines.MemoryBroker();
  const fleet = floorFleet(FLEET.GANTRY);
  const floor = new Floor();
  const entered: string[] = [];
  floor.join(PROCESS.COVERING, 'cover-01');
  const enter = floor.enter.bind(floor);
  floor.enter = (carrierId: string) => {
    entered.push(carrierId);
    enter(carrierId);
  };
  const def = fleet.machines[0];
  let blanks = 0;
  const gantry = new MockGantry(def, fleet, new Machines.MemoryMachineLink(broker), {
    topicRoot: GANTRY_TOPIC_ROOT, timezone: TIMEZONE, cycleMs: 3, heartbeats: false, releaseIdleMs: 60_000, mintPlate: () => `PL-B${++blanks}`, ...settings,
  }, floor);
  const heard: Array<{ channel: string; body: Record<string, any>; retained: boolean }> = [];
  broker.connect(OBSERVER);
  broker.subscribe(OBSERVER, `${GANTRY_TOPIC_ROOT}/${SITE_ID}/#`, (msg) => {
    const at = parseSpecTopic(GANTRY_TOPIC_ROOT, msg.topic);
    if (!at || !msg.payload) return;
    heard.push({ channel: at.channel, body: JSON.parse(msg.payload), retained: Boolean(msg.retained) });
  });
  await gantry.start();

  const ident = wireIdentOf(fleet, def.machineId);
  const sent = new SentMoves();
  /** Send one action as the site's codec writes it; returns its message. */
  const sendMove = (request: MoveRequest = {}, cmdId: string = randomUUID(), attempt = 1): Record<string, any> => {
    const move = request.move ?? GANTRY_MOVE.UNLOAD;
    const unitId = request.unitId ?? 'A-1042-1';
    const printer = request.printer ?? 'PRN-002';
    const args = {
      jobId: request.jobId ?? randomUUID(),
      orderRef: unitId,
      recipe: { id: 'move-plate', version: '1' },
      units: [{ unitId, carrierId: request.carrierId === undefined ? 'PL-7' : request.carrierId }],
      parameters: {
        action: move, targetMachineId: printer, printerId: printerUuid(printer), printerLocation: printerLocation('line-01', 2), cubby: cubbyOf(2),
        plateType: 'textured-pei', printJobId: move === GANTRY_MOVE.UNLOAD ? subtaskName('twin-p1s-02-3-printing', unitId) : null,
      },
    };
    const [wire] = encodeMove(GANTRY_TOPIC_ROOT, TIMEZONE, ident, { cmdId, op: Machines.OP.DISPATCH, args, attempt, retry: attempt > 1 }, sent);
    const message = JSON.parse(wire.payload);
    // The site never writes a move without one, so the test takes it off the wire
    if (request.noCubby) for (const key of ['printer_row', 'printer_column', 'printer_side']) delete message[key];
    broker.publish(wire.topic, JSON.stringify(message));
    return message;
  };
  /** Ask the gantry for its state, or restore its nest, as the site's codec writes it; returns its message. */
  const request = (op: string, args: Record<string, unknown> = {}, cmdId: string = randomUUID()): Record<string, any> => {
    const [wire] = encodeMove(GANTRY_TOPIC_ROOT, TIMEZONE, ident, { cmdId, op, args }, sent);
    broker.publish(wire.topic, wire.payload);
    return JSON.parse(wire.payload);
  };
  const settle = async (): Promise<void> => {
    for (let pass = 0; pass < 4; pass++) {
      await new Promise<void>((done) => setTimeout(done, 5));
      await gantry.idle();
    }
  };
  const events = (name?: string) => heard
    .filter((msg) => msg.channel === SPEC_CHANNEL.EVENTS && (!name || msg.body.message_name === name))
    .map((msg) => msg.body);

  return {
    broker, fleet, floor, gantry, heard, entered, logged, ident, sendMove, request, settle, events,
    /** The events of its actions and its nest, in order; its state reports are read with `states`. */
    names: () => events().map((body) => body.message_name).filter((name) => name !== MESSAGE.GANTRY_STATE),
    states: () => events(MESSAGE.GANTRY_STATE),
    telemetry: () => heard.filter((msg) => msg.channel === SPEC_CHANNEL.TELEMETRY).map((msg) => msg.body),
    acks: () => events(MESSAGE.SCHEDULE_GANTRY_ACK),
    clientId: `${fleet.siteId}-${def.line ?? LINE_DEFAULT}-${def.address ?? def.machineId}`,
  };
}

export type GantryHarness = Awaited<ReturnType<typeof makeGantryHarness>>;
