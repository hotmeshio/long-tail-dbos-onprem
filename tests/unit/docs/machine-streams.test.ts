import { Machines } from '@hotmeshio/long-tail';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Floor } from '../../../mock/floor';
import { MockGantry } from '../../../mock/machines/gantry';
import { SentMoves, encodeMove } from '../../../src/fleets/gantry/encode';
import { cubbyOf, printerLocation, printerUuid } from '../../../src/floor/printer-identity';
import { FLEET, GANTRY_MOVE, LINE_DEFAULT, PROCESS } from '../../../src/modules/constants';
import { spyOnLog } from '../../helpers/log-spy';
import { TOPIC_ROOT, makePrinterHarness, projectFile } from '../../helpers/printer-harness';
import { encodeReceipts } from '../../../src/fleets/spec/encode';
import { MESSAGE, RECEIPTED, parseSpecTopic } from '../../../src/fleets/spec';
import { EDGE_UUID } from '../../helpers/spec-messages';
import { floorFleet, makeStationHarness, shareFile, STATION_TOPIC_ROOT, TIMEZONE, wireIdentOf, type StationHarness } from '../../helpers/station-harness';
import { recordStream } from '../../helpers/stream-recorder';
import { programsOf, striking } from '../../helpers/trial-program';
import { AREA, PRINTER_FAULT } from '../../../src/trials';

const STREAMS = '../../../docs/machine-streams';

beforeEach(() => {
  spyOnLog();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A mock P1S carried onto the site by the connector, with the site's stream of it recorded. */
async function printerStream(settings: Parameters<typeof makePrinterHarness>[0], play: (rig: ReturnType<typeof makePrinterHarness>) => Promise<void>): Promise<string> {
  const rig = makePrinterHarness(settings);
  const stream = recordStream(rig.broker, TOPIC_ROOT, rig.fleet.siteId, rig.fleet.fleetId);
  await rig.printer.start();
  rig.connect();
  await rig.settle(20);
  rig.stage();
  await play(rig);
  // Read before the connector stops, which marks the printer down.
  const json = stream.json();
  await rig.disconnect();
  await rig.printer.stop();
  return json;
}

/** Confirm each event the spec receipts the moment it arrives, as the site's gateway does once it has saved it. */
function receiptEvents(rig: StationHarness): void {
  rig.broker.connect('site');
  rig.broker.subscribe('site', `${STATION_TOPIC_ROOT}/+/+/eqp-host/+/events`, (msg) => {
    const event = JSON.parse(msg.payload);
    const at = parseSpecTopic(STATION_TOPIC_ROOT, msg.topic);
    if (!at || !RECEIPTED.includes(event.message_name)) return;
    const station = rig.fleets.flatMap((fleet) => fleet.machines).find((m) => m.address === at.address)!.machineId;
    const ident = wireIdentOf(rig.fleetOf(station), station);
    for (const wire of encodeReceipts(STATION_TOPIC_ROOT, TIMEZONE, ident, [event.message_id])) rig.broker.publish(wire.topic, wire.payload);
  });
}

const resume = { print: { sequence_id: 'cmd-resume', command: 'resume', param: '' } };

describe('the machine streams in docs/machine-streams', () => {
  it('printer: answers pushall, prints the file on its card, and finishes', async () => {
    const json = await printerStream({}, async (rig) => {
      rig.ask({ pushing: { sequence_id: 'cmd-snapshot', command: 'pushall' } });
      await rig.settle();
      rig.ask(projectFile());
      await rig.until('FINISH');
    });
    await expect(json).toMatchFileSnapshot(`${STREAMS}/printer-print.json`);
  });

  it('printer: runs out of filament partway, pauses, and finishes once resumed', async () => {
    const json = await printerStream({ programs: programsOf(striking(AREA.PRINTER, PRINTER_FAULT.FILAMENT_OUT)) }, async (rig) => {
      rig.ask(projectFile());
      await rig.until('PAUSE');
      rig.ask(resume);
      await rig.until('FINISH');
    });
    await expect(json).toMatchFileSnapshot(`${STREAMS}/printer-filament-out.json`);
  });

  it('printer: is paused, resumed, then stopped by hand', async () => {
    const json = await printerStream({ cycleMs: 600 }, async (rig) => {
      rig.ask(projectFile());
      await rig.settle(60);
      for (const command of ['pause', 'resume', 'stop']) {
        rig.ask({ print: { sequence_id: `cmd-${command}`, command, param: '' } });
        await rig.settle(20);
      }
    });
    await expect(json).toMatchFileSnapshot(`${STREAMS}/printer-pause-stop.json`);
  });

  it('gantry: says what it holds, swaps a printed plate into its nest, loads a bare bed, answers a state request, then releases and refills its nest, each report receipted', async () => {
    const broker = new Machines.MemoryBroker();
    const fleet = floorFleet(FLEET.GANTRY);
    let plate = 4821;
    const floor = new Floor();
    floor.join(PROCESS.COVERING, 'cover-01');
    const gantry = new MockGantry(fleet.machines[0], fleet, new Machines.MemoryMachineLink(broker), {
      topicRoot: STATION_TOPIC_ROOT, timezone: TIMEZONE, cycleMs: 3, heartbeats: false, releaseIdleMs: 30, mintPlate: () => `PL-00${++plate}`,
    }, floor);
    const stream = recordStream(broker, STATION_TOPIC_ROOT, fleet.siteId, LINE_DEFAULT);
    const ident = wireIdentOf(fleet, fleet.machines[0].machineId);
    broker.connect('site');
    broker.subscribe('site', `${STATION_TOPIC_ROOT}/+/+/eqp-host/+/events`, (msg) => {
      const event = JSON.parse(msg.payload);
      if (!RECEIPTED.includes(event.message_name)) return;
      for (const wire of encodeReceipts(STATION_TOPIC_ROOT, TIMEZONE, ident, [event.message_id])) broker.publish(wire.topic, wire.payload);
    });
    await gantry.start();
    const sent = new SentMoves();
    const actions = [
      {
        cmdId: 'cmd-unload', jobId: '8f04d26c-0a1b-5c2d-8e3f-405162738495', move: GANTRY_MOVE.UNLOAD, printer: 'PRN-001', position: 1,
        unit: { unitId: 'A-1042-1', carrierId: 'PL-004800' }, printJobId: 'twin-p1s-01-13-printing~A-1042-1',
      },
      {
        cmdId: 'cmd-load', jobId: '05c13d8e-1a2b-5c3d-8e4f-5a6b7c8d9e0f', move: GANTRY_MOVE.LOAD, printer: 'PRN-002', position: 2,
        unit: { unitId: '05c13d8e-1a2b-5c3d-8e4f-5a6b7c8d9e0f', carrierId: null }, printJobId: null,
      },
    ];
    for (const action of actions) {
      const args = {
        jobId: action.jobId, orderRef: action.unit.unitId, recipe: { id: 'move-plate', version: '1' }, units: [action.unit],
        parameters: {
          action: action.move, targetMachineId: action.printer, printerId: printerUuid(action.printer),
          printerLocation: printerLocation('line-01', action.position), cubby: cubbyOf(action.position), plateType: 'textured-pei', printJobId: action.printJobId,
        },
      };
      for (const wire of encodeMove(STATION_TOPIC_ROOT, TIMEZONE, ident, { cmdId: action.cmdId, op: Machines.OP.DISPATCH, args }, sent)) broker.publish(wire.topic, wire.payload);
      await new Promise((done) => setTimeout(done, 5));
      await gantry.idle();
    }
    for (const wire of encodeMove(STATION_TOPIC_ROOT, TIMEZONE, ident, { cmdId: 'cmd-state', op: MESSAGE.REQUEST_GANTRY_STATE, args: {} }, sent)) broker.publish(wire.topic, wire.payload);
    await new Promise((done) => setTimeout(done, 60));
    await gantry.idle();
    await gantry.stop();
    await expect(stream.json()).toMatchFileSnapshot(`${STREAMS}/gantry-moves.json`);
  });

  it('station: scans a carrier in, reads its files, works it, passes it on, and each event is receipted', async () => {
    const outline = shareFile('outline.json', '{"frame":"round-48"}');
    const rig = makeStationHarness({}, {}, { [outline.artifact.file_path]: outline.content });
    const trimmer = rig.fleetOf('trim-01');
    const stream = recordStream(rig.broker, STATION_TOPIC_ROOT, trimmer.siteId, LINE_DEFAULT);
    receiptEvents(rig);
    await rig.start();
    rig.arrive(PROCESS.TRIMMING, 'PL-004821');
    await rig.settle();
    await rig.answer('trim-01', { recipe: { recipe_id: 'REC-TRIM-STD', recipe_version: '1', artifacts: [outline.artifact], process_parameters: { cut_tolerance_mm: 0.5, grind: true } } });
    await rig.stop();
    const edge = stream.messages.filter((message) => message.topic.includes(`/${EDGE_UUID}/`));
    await expect(`${JSON.stringify(edge, null, 2)}\n`).toMatchFileSnapshot(`${STREAMS}/station-visit.json`);
  });
});
