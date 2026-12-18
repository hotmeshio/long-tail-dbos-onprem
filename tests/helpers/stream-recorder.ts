import { Machines } from '@hotmeshio/long-tail';

const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const LOCAL_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?[+-]\d{2}:\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const OBSERVER = 'stream-recorder';

/** One MQTT message as a reader of the docs sees it. */
export interface StreamMessage {
  direction: 'to machine' | 'from machine';
  topic: string;
  retained?: true;
  payload: unknown;
}

type Broker = InstanceType<typeof Machines.MemoryBroker>;

/** Times, ids and hashes differ on every run; the docs show what stands in their place. */
function steady(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(steady);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, steady(inner)]));
  }
  if (typeof value !== 'string') return value;
  if (TIME.test(value)) return '<time>';
  if (LOCAL_TIME.test(value)) return '<local time>';
  if (UUID.test(value)) return '<uuid>';
  if (SHA256.test(value)) return '<sha256>';
  return value;
}

/** Record every message under one topic line (a fleet for the printers, a production line for the spec), in order, with run-to-run values replaced. */
export function recordStream(broker: Broker, topicRoot: string, siteId: string, lineId: string) {
  const messages: StreamMessage[] = [];
  const toMachine = [`/${Machines.CHANNEL.CMD}`, '/request', '/commands'];
  broker.connect(OBSERVER);
  broker.subscribe(OBSERVER, Machines.lineFilter(topicRoot, siteId, lineId), (msg: { topic: string; payload: string; retained?: boolean }) => {
    messages.push({
      direction: toMachine.some((end) => msg.topic.endsWith(end)) ? 'to machine' : 'from machine',
      topic: msg.topic,
      ...(msg.retained ? { retained: true as const } : {}),
      payload: steady(JSON.parse(msg.payload)),
    });
  });
  return {
    messages,
    /** The stream as the JSON a doc file holds. */
    json: () => `${JSON.stringify(messages, null, 2)}\n`,
  };
}
