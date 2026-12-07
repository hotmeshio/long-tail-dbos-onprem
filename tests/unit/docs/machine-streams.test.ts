import { Machines } from '@hotmeshio/long-tail';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Floor } from '../../../mock/floor';
import { MockGantry } from '../../../mock/machines/gantry';
import { FLEET, GANTRY_OP } from '../../../src/modules/constants';
import { spyOnLog } from '../../helpers/log-spy';
import { TOPIC_ROOT, dispatchArgs, makePrinterHarness, stubArtifact } from '../../helpers/printer-harness';
import { floorFleet, makeStationHarness, STATION_TOPIC_ROOT } from '../../helpers/station-harness';
import { recordStream } from '../../helpers/stream-recorder';

const STREAMS = '../../../docs/machine-streams';
const { OP } = Machines;

beforeEach(() => {
  spyOnLog();
  stubArtifact();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function printerStream(settings: Parameters<typeof makePrinterHarness>[0], jobs: string[]): Promise<string> {
  const rig = makePrinterHarness(settings);
  const stream = recordStream(rig.broker, TOPIC_ROOT, rig.fleet.siteId, rig.fleet.fleetId);
  await rig.printer.start();
  for (const jobId of jobs) {
    rig.send(OP.DISPATCH, dispatchArgs({ jobId }), `cmd-${jobId}`);
    await rig.settle();
  }
  await rig.printer.stop();
  return stream.json();
}

describe('the machine streams in docs/machine-streams', () => {
  it('printer: comes online, prints one job, goes offline', async () => {
    await expect(await printerStream({}, ['A-1042-print'])).toMatchFileSnapshot(`${STREAMS}/printer-print.json`);
  });

  it('printer: runs out of filament partway through a job', async () => {
    await expect(await printerStream({ spoolPrints: 1, spoolLeft: 0 }, ['A-1043-print'])).toMatchFileSnapshot(`${STREAMS}/printer-filament-out.json`);
  });

  it('printer: is paused, resumed, then stopped by hand', async () => {
    const rig = makePrinterHarness({ cycleMs: 600 });
    const stream = recordStream(rig.broker, TOPIC_ROOT, rig.fleet.siteId, rig.fleet.fleetId);
    const beat = () => new Promise((done) => setTimeout(done, 15));
    await rig.printer.start();
    rig.send(OP.DISPATCH, dispatchArgs({ jobId: 'A-1044-print' }), 'cmd-A-1044-print');
    await beat();
    for (const op of [OP.PAUSE, OP.RESUME, OP.STOP]) {
      rig.send(op, {}, `cmd-${op}`);
      await beat();
    }
    await rig.settle();
    await rig.printer.stop();
    await expect(stream.json()).toMatchFileSnapshot(`${STREAMS}/printer-pause-stop.json`);
  });

  it('gantry: swaps a printed plate for a blank one, then plates a bare bed', async () => {
    const broker = new Machines.MemoryBroker();
    const fleet = floorFleet(FLEET.GANTRY);
    const gantry = new MockGantry(fleet.machines[0], fleet, new Machines.MemoryMachineLink(broker), {
      topicRoot: TOPIC_ROOT, cycleMs: 2, heartbeats: false, mintPlate: () => 'PL-004822',
    }, new Floor());
    const stream = recordStream(broker, TOPIC_ROOT, fleet.siteId, fleet.fleetId);
    await gantry.start();
    const commands = Machines.machineTopic(TOPIC_ROOT, gantry.ident, Machines.CHANNEL.CMD);
    const moves = [
      { cmdId: 'cmd-swap', op: GANTRY_OP.SWAP_PLATE, args: { printer: 'PRN-001', position: 1, plateSerial: 'PL-004821', reload: true } },
      { cmdId: 'cmd-load', op: GANTRY_OP.LOAD_PLATE, args: { printer: 'PRN-002', position: 2 } },
    ];
    for (const move of moves) {
      broker.publish(commands, JSON.stringify(Machines.buildEnvelope(gantry.ident, move)));
      await new Promise((done) => setTimeout(done, 20));
      await gantry.idle();
    }
    await gantry.stop();
    await expect(stream.json()).toMatchFileSnapshot(`${STREAMS}/gantry-moves.json`);
  });

  it('station: scans a plate in, works it, and passes it on', async () => {
    const rig = makeStationHarness();
    const stream = recordStream(rig.broker, STATION_TOPIC_ROOT, rig.fleet.siteId, rig.fleet.fleetId);
    await rig.start();
    rig.floor.enter('PL-004821');
    await rig.settle();
    await rig.answer('edge-01');
    await rig.stop();
    const edge = stream.messages.filter((message) => message.topic.includes('/edge-01/'));
    await expect(`${JSON.stringify(edge, null, 2)}\n`).toMatchFileSnapshot(`${STREAMS}/station-visit.json`);
  });
});
