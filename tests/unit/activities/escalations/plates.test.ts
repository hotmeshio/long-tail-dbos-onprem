import { beforeEach, describe, expect, it, vi } from 'vitest';

const escalations = vi.hoisted(() => ({ create: vi.fn() }));
const createClient = vi.hoisted(() => vi.fn());
const machines = vi.hoisted(() => ({
  MAX_MACHINE_PAGE: 500,
  listMachines: vi.fn(),
  targetOf: (machine: Record<string, string>) => ({ siteId: machine.siteId, lineId: machine.fleetId, machineId: machine.machineId, role: machine.role }),
  commandRow: (target: Record<string, string>, op: string, args: Record<string, unknown>) => ({
    role: target.role, type: 'machine-command', subtype: op, priority: 2,
    metadata: { siteId: target.siteId, lineId: target.lineId, machineId: target.machineId, op, args },
  }),
}));
const bot = vi.hoisted(() => ({ workflowBotId: vi.fn() }));
vi.mock('@hotmeshio/long-tail', () => ({ api: {}, Machines: machines, createClient }));
vi.mock('../../../../src/config/workflow-bot', () => bot);

import { callPlate } from '../../../../src/activities/escalations/plates';
import { loadConfig } from '../../../../src/modules/config';
import { FLEET, PROCESS, ROLE, STATION_MESSAGE } from '../../../../src/modules/constants';

const KEY = 'A-1042-3-reviewing-call';
const station = (machineId: string, enabled = true) => ({ siteId: loadConfig().siteId, fleetId: FLEET.STATIONS, machineId, process: PROCESS.MOUNTING, role: ROLE.STATIONS, enabled });
const call = () => callPlate(KEY, PROCESS.MOUNTING, 'PLT-7', 'A-1042');

describe('callPlate', () => {
  beforeEach(() => {
    escalations.create.mockReset();
    escalations.create.mockResolvedValue({ status: 201, data: { id: 'call-1' } });
    machines.listMachines.mockReset();
    machines.listMachines.mockResolvedValue({ machines: [station('mount-01')] });
    bot.workflowBotId.mockResolvedValue('workflow-bot-id');
    createClient.mockReturnValue({ escalations });
  });

  it('reads the stations of the process on this site', async () => {
    await call();
    expect(machines.listMachines).toHaveBeenCalledWith({ site: loadConfig().siteId, fleet: FLEET.STATIONS, process: PROCESS.MOUNTING, limit: machines.MAX_MACHINE_PAGE });
  });

  it('parks one command per key on the station queue, naming the plate and the order', async () => {
    expect(await call()).toEqual({ machineId: 'mount-01' });
    expect(escalations.create).toHaveBeenCalledTimes(1);
    expect(escalations.create).toHaveBeenCalledWith({
      role: ROLE.STATIONS,
      type: 'machine-command',
      subtype: STATION_MESSAGE.ENTRY_CALL,
      priority: 2,
      metadata: {
        siteId: loadConfig().siteId, lineId: FLEET.STATIONS, machineId: 'mount-01',
        op: STATION_MESSAGE.ENTRY_CALL, args: { carrier_id: 'PLT-7' }, orderId: 'A-1042',
      },
      signal_key: KEY,
    });
  });

  it('calls the first enabled station', async () => {
    machines.listMachines.mockResolvedValue({ machines: [station('mount-01', false), station('mount-02')] });
    expect(await call()).toEqual({ machineId: 'mount-02' });
  });

  it('calls no station when the process has none', async () => {
    machines.listMachines.mockResolvedValue({ machines: [station('mount-01', false)] });
    expect(await call()).toEqual({ machineId: null });
    expect(escalations.create).not.toHaveBeenCalled();
  });

  it('throws when the site refuses the command', async () => {
    escalations.create.mockResolvedValue({ status: 403, error: 'forbidden' });
    await expect(call()).rejects.toThrow('call plate PLT-7 to mount-01: forbidden');
  });
});
