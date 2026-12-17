import { describe, expect, it, vi } from 'vitest';

import { bridgedPrinters } from '../../../../../src/fleets/printer/bambu/connector';
import { floorFleet } from '../../../../helpers/station-harness';
import { spyOnLog } from '../../../../helpers/log-spy';
import { FLEET, LOG_EVENTS } from '../../../../../src/modules/constants';

const ROOT = 'line/v1';
const ENV = { BAMBU_HOSTS: '*:10.0.0.21', BAMBU_ACCESS_CODES: '*:code-a' };

describe('the printers\' connector', () => {
  const fleet = floorFleet(FLEET.PRINTER);
  const first = fleet.machines[0];
  const serial = first.address ?? first.machineId;

  it('bridges each printer\'s report onto the site and the site\'s requests to the printer, under its serial', () => {
    const [device] = bridgedPrinters(ROOT, { ...fleet, machines: [first] }, ENV);
    expect(device).toMatchObject({
      key: serial,
      remote: { url: 'mqtts://10.0.0.21:8883', username: 'bblp', password: 'code-a' },
      inbound: [{ remote: `device/${serial}/report`, local: `line/v1/site-1/printer/${serial}/report` }],
      outbound: [{ local: `line/v1/site-1/printer/${serial}/request`, remote: `device/${serial}/request` }],
      presence: `line/v1/site-1/printer/${serial}/bridge`,
    });
  });

  it('asks a printer for every field each time its broker answers', async () => {
    const [device] = bridgedPrinters(ROOT, { ...fleet, machines: [first] }, ENV);
    const send = vi.fn(async () => undefined);
    await device.onUp!(send);
    expect(send).toHaveBeenCalledWith(`device/${serial}/request`, JSON.stringify({ pushing: { sequence_id: 'bridge', command: 'pushall' } }));
  });

  it('bridges every printer in the fleet', () => {
    expect(bridgedPrinters(ROOT, fleet, ENV).map((d) => d.key)).toEqual(fleet.machines.map((m) => m.address ?? m.machineId));
  });

  it('leaves out a printer the site cannot log in to, and says so', () => {
    const logs = spyOnLog();
    expect(bridgedPrinters(ROOT, fleet, { BAMBU_HOSTS: '*:10.0.0.21' })).toEqual([]);
    expect(logs.events()).toContain(LOG_EVENTS.PRINTER_UNREACHABLE);
  });
});
