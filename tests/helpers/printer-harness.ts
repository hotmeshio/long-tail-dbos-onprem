import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Machines } from '@hotmeshio/long-tail';

import { BAMBU_CHANNEL } from '../../src/fleets/printer/bambu';
import { bridgedPrinters } from '../../src/fleets/printer/bambu/connector';
import { deviceTopic } from '../../src/fleets/printer/bambu/protocol';
import { memoryBridge } from './memory-bridge';
import { MockPrinter, type PrinterSettings } from '../../mock/machines/printer';
import type { PrinterLink } from '../../mock/machines/printer-broker';
import { printerTls, type PrinterTls } from '../../mock/machines/printer-tls';
import { FLEET } from '../../src/modules/constants';
import { floorFleet } from './station-harness';

export const TOPIC_ROOT = 'line/v1';
export const ACCESS_CODE = 'mock-printer';
export const FILE = 'A-1042-1.gcode.3mf';
const OBSERVER = 'test-observer';

let tls: PrinterTls | undefined;
/** One certificate for the test printer, issued to its serial. */
export const testTls = () => (tls ??= printerTls(floorFleet(FLEET.PRINTER).machines[0].address ?? 'PRN-001', mkdtempSync(join(tmpdir(), 'printer-tls-'))));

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

/** The printer's own broker, in memory. */
function memoryPrinterLink(broker: InstanceType<typeof Machines.MemoryBroker>, clientId: string): PrinterLink {
  const link = new Machines.MemoryMachineLink(broker);
  return {
    get connected() { return link.connected; },
    connect: () => link.connect({ clientId, will: { topic: `${clientId}/gone`, payload: '', retain: false } }),
    publish: (topic, payload, opts) => link.publish(topic, payload, opts),
    subscribe: (filter, handler) => link.subscribe(filter, handler),
    disconnect: () => link.disconnect(true),
  };
}

/** How the test site logs in to its printers' brokers. */
const SITE_ENV = { BAMBU_HOSTS: '*:printer', BAMBU_ACCESS_CODES: `*:${ACCESS_CODE}` };

/** A mock P1S on an in-memory broker of its own, with an observer that hears its report topic. */
export function makePrinterHarness(settings: Partial<PrinterSettings> = {}) {
  const broker = new Machines.MemoryBroker();
  const fleet = floorFleet(FLEET.PRINTER);
  const def = fleet.machines[0];
  const printer = new MockPrinter(def, fleet, memoryPrinterLink(broker, `printer-${def.machineId}`), {
    cycleMs: 22, card: { port: 0, code: ACCESS_CODE }, tls: testTls(), ...settings,
  });
  const topic = (channel: string) => deviceTopic(def.address ?? def.machineId, channel);
  /** The printer's channel on the site broker, where the connector carries it. */
  const siteTopic = (channel: string) => Machines.machineTopic(TOPIC_ROOT, printer.ident, channel);
  const bridge = memoryBridge(broker, bridgedPrinters(TOPIC_ROOT, { ...fleet, machines: [def] }, SITE_ENV));
  let bridged = false;
  const reports: Record<string, any>[] = [];
  broker.connect(OBSERVER);
  broker.subscribe(OBSERVER, topic(BAMBU_CHANNEL.REPORT), (msg) => reports.push(JSON.parse(msg.payload)));
  const pause = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

  return {
    broker, fleet, printer, reports, topic, siteTopic,
    /** Start the connector, which carries the printer onto the site's topics. */
    connect() {
      bridged = true;
      bridge.start();
    },
    async disconnect() {
      bridged = false;
      await bridge.stop();
    },
    /** Put a file on the printer's card, as an FTPS upload would. */
    stage(name: string = FILE) {
      printer.card.set(name, { name, bytes: 10, sha256: 'a'.repeat(64), at: new Date().toISOString() });
    },
    /** Publish one request: on the site's topic once the connector runs, as the gateway does, else on the printer's own. */
    ask(body: Record<string, unknown>) {
      broker.publish((bridged ? siteTopic : topic)(BAMBU_CHANNEL.REQUEST), JSON.stringify(body));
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
  };
}

export type PrinterHarness = ReturnType<typeof makePrinterHarness>;
