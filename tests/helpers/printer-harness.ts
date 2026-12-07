import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Machines } from '@hotmeshio/long-tail';

import { BAMBU_CHANNEL } from '../../src/fleets/printers/bambu';
import { MockPrinter, type PrinterSettings } from '../../mock/machines/printer';
import { cardTls, type CardTls } from '../../mock/machines/printer-card';
import { FLEET } from '../../src/modules/constants';
import { floorFleet } from './station-harness';

export const TOPIC_ROOT = 'line/v1';
export const ACCESS_CODE = 'mock-printer';
export const FILE = 'A-1042-1.gcode.3mf';
const OBSERVER = 'test-observer';

let tls: CardTls | undefined;
/** One certificate for every test printer. */
export const testTls = () => (tls ??= cardTls(mkdtempSync(join(tmpdir(), 'printer-tls-'))));

/** A print request for the file on the card, as the codec builds it. */
export function projectFile(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    print: {
      sequence_id: 'row-1:dispatch', command: 'project_file', param: 'Metadata/plate_1.gcode',
      project_id: '0', profile_id: '0', task_id: '0', subtask_id: '0', subtask_name: 'twin-p1s-01-13-printing~A-1042',
      url: `file:///sdcard/cache/${FILE}`, md5: '', timelapse: false, bed_type: 'auto', bed_levelling: true,
      flow_cali: false, vibration_cali: false, layer_inspect: false, use_ams: false, ams_mapping: [],
      ...overrides,
    },
  };
}

/** A mock P1S on an in-memory broker, with an observer that hears its bridged report topic. */
export function makePrinterHarness(settings: Partial<PrinterSettings> = {}) {
  const broker = new Machines.MemoryBroker();
  const fleet = floorFleet(FLEET.PRINTERS);
  const link = new Machines.MemoryMachineLink(broker);
  const printer = new MockPrinter(fleet.machines[0], fleet, link, {
    topicRoot: TOPIC_ROOT, cycleMs: 22, card: { port: 0, code: ACCESS_CODE, tls: testTls() }, ...settings,
  });
  const topic = (channel: string) => Machines.machineTopic(TOPIC_ROOT, printer.ident, channel);
  const reports: Record<string, any>[] = [];
  broker.connect(OBSERVER);
  broker.subscribe(OBSERVER, topic(BAMBU_CHANNEL.REPORT), (msg) => reports.push(JSON.parse(msg.payload)));
  const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

  return {
    broker, fleet, printer, reports, topic,
    /** Put a file on the printer's card, as an FTPS upload would. */
    stage(name: string = FILE) {
      printer.card.set(name, { name, bytes: 10, sha256: 'a'.repeat(64), at: new Date().toISOString() });
    },
    /** Publish one request on the printer's request topic. */
    ask(body: Record<string, unknown>) {
      broker.publish(topic(BAMBU_CHANNEL.REQUEST), JSON.stringify(body));
    },
    async settle(ms = 0) {
      await new Promise<void>((done) => setImmediate(done));
      await printer.idle();
      if (ms) await pause(ms);
    },
    /** Wait until the printer reports a state. */
    async until(gcodeState: string, timeoutMs = 2_000) {
      const end = Date.now() + timeoutMs;
      while (printer.state.gcode_state !== gcodeState && Date.now() < end) await pause(5);
      await this.settle();
    },
    statuses: () => reports.filter((r) => r.print?.command === 'push_status').map((r) => r.print),
    acks: () => reports.filter((r) => r.print && r.print.command !== 'push_status').map((r) => r.print),
    bridge: () => broker.retained(topic(BAMBU_CHANNEL.BRIDGE))[0]?.payload,
  };
}

export type PrinterHarness = ReturnType<typeof makePrinterHarness>;
