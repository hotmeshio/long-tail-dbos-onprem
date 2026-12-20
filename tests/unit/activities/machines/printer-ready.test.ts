import { beforeEach, describe, expect, it, vi } from 'vitest';

const { readMachine, publish, log } = vi.hoisted(() => ({ readMachine: vi.fn(), publish: vi.fn(), log: vi.fn() }));
vi.mock('../../../../src/activities/machines/fleet', () => ({ readMachine }));
vi.mock('../../../../src/brokers/conveyor/mqtt-publish', () => ({ mqttPublish: () => publish }));
vi.mock('../../../../src/lib/logger', () => ({ log }));
vi.mock('../../../../src/modules/config', () => ({
  loadConfig: () => ({ siteId: 'site-1', nodeId: 'node-1', line: { timezone: 'America/Chicago' } }),
  loadMachineMqtt: () => ({ url: 'mqtt://nats:1883' }),
  topicRoots: () => ({ spec: 'acme/v1', printer: 'line/v1' }),
}));

import { READY_PUBLISHER, announcePrinterReady, readyMessage } from '../../../../src/activities/machines/printer-ready';
import { printerUuid } from '../../../../src/floor/printer-identity';
import { MESSAGE } from '../../../../src/fleets/spec';
import { LOG_EVENTS } from '../../../../src/modules/constants';
import { keysOf, specKeysOf } from '../../../fixtures/spec-keys';

beforeEach(() => {
  readMachine.mockReset();
  publish.mockReset();
  log.mockReset();
});

describe('readyMessage', () => {
  it('is the printer\'s ready_for_work as Long Tail logs it: the printer\'s UUID, its location, no plate, in the spec shape', () => {
    const { topic, payload } = readyMessage('site-1', 'line-01', 'PRN-003', 'line-01-P03', 'America/Chicago', new Date('2026-12-17T20:00:00.000Z'));
    const message = JSON.parse(payload);
    expect(topic).toBe(`acme/v1/site-1/line-01/eqp-host/${printerUuid('PRN-003')}/events`);
    expect(keysOf(message)).toEqual(specKeysOf(MESSAGE.READY_FOR_WORK));
    expect(message).toMatchObject({
      message_name: MESSAGE.READY_FOR_WORK, line_id: 'line-01', machine_id: printerUuid('PRN-003'), station_id: 'line-01-P03', publisher_id: READY_PUBLISHER,
      carrier_id: null, responding_to_uuid: null, retry: 0,
    });
  });
});

describe('announcePrinterReady', () => {
  it('publishes the echo for the printer where the registry says it is installed', async () => {
    readMachine.mockResolvedValue({ machineId: 'p1s-03', line: 'line-01', attributes: { position: 3 } });
    await announcePrinterReady('PRN-003', 'p1s-03');
    expect(JSON.parse(publish.mock.calls[0][1])).toMatchObject({ station_id: 'line-01-P03' });
  });

  it('logs a publish that fails and never throws: the echo is a log line, not work', async () => {
    readMachine.mockResolvedValue(null);
    publish.mockRejectedValue(new Error('broker down'));
    await expect(announcePrinterReady('PRN-003', 'p1s-03')).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledWith(LOG_EVENTS.PRINTER_READY_UNSENT, { machineId: 'p1s-03', reason: 'broker down' });
  });
});
