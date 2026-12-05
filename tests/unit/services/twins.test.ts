import { resolve } from 'node:path';

import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ listMachines: vi.fn(), start: vi.fn(), status: vi.fn(), on: vi.fn(() => () => undefined) }));
vi.mock('@dbos-inc/dbos-sdk', () => ({
  DBOS: {
    getWorkflowStatus: h.status, registerWorkflow: vi.fn((fn: unknown) => fn), startWorkflow: vi.fn((wf: unknown, opts: unknown) => (input: unknown) => h.start(wf, opts, input)) },
}));
vi.mock('@hotmeshio/long-tail', async (io) => {
  const actual = await io<typeof import('@hotmeshio/long-tail')>();
  return {
    ...actual,
    Machines: { ...actual.Machines, listMachines: h.listMachines },
    eventRegistry: { getAdapter: vi.fn(() => ({ on: h.on })) },
  };
});

import { followFleets, startTwins } from '../../../src/services/twins';
import { loadConfig } from '../../../src/modules/config';
import { ROLE } from '../../../src/modules/constants';
import { printerTwin } from '../../../src/workflows/printer-twin';
import { stationTwin } from '../../../src/workflows/station-twin';
import { spyOnLog } from '../../helpers/log-spy';

const FLEETS_DIR = resolve(__dirname, '../../../fleets');
const config = loadConfig({ ...process.env, PRINTERS_FILE: `${FLEETS_DIR}/printers.json`, CELL_FILE: `${FLEETS_DIR}/cell.json`, SERVICE_EVERY: '3' });
const row = (fleetId: string, machineId: string, role: string, patch: Record<string, unknown> = {}) => ({ siteId: 'site-1', fleetId, machineId, role, address: null, enabled: true, ...patch });

beforeEach(() => {
  spyOnLog();
  h.start.mockReset();
  h.status.mockReset().mockResolvedValue(null);
  h.listMachines.mockResolvedValue({ machines: [
    row('print-1', 'p1s-01', ROLE.PRINTER_FLEET, { address: 'PRN-001' }),
    row('print-1', 'p1s-04', ROLE.PRINTER_FLEET),
    row('finish-1', 'glue-01', ROLE.GLUER),
    row('finish-1', 'trim-02', ROLE.TRIMMER, { enabled: false }),
  ] });
});

describe('twins', () => {
  it('starts a twin for every machine in service, each under its own id, printers with the gantry and service policy', async () => {
    expect(await startTwins(config)).toBe(3);
    const started = h.start.mock.calls.map(([wf, opts, input]) => [wf, (opts as { workflowID: string }).workflowID, input]);
    expect(started[0]).toEqual([printerTwin, 'twin-print-1-p1s-01', expect.objectContaining({
      serialNumber: 'PRN-001', serviceEvery: 3, gantry: { siteId: 'site-1', fleetId: 'cell-1', machineId: 'gantry-01', role: ROLE.GANTRY },
    })]);
    expect(started[1]).toEqual([printerTwin, 'twin-print-1-p1s-04', expect.objectContaining({ serialNumber: 'p1s-04' })]);
    expect(started[2]).toEqual([stationTwin, 'twin-finish-1-glue-01', { station: { siteId: 'site-1', fleetId: 'finish-1', machineId: 'glue-01', role: ROLE.GLUER } }]);
  });

  it('leaves a twin that already exists to DBOS', async () => {
    h.status.mockImplementation(async (id: string) => (id === 'twin-print-1-p1s-01' ? { status: 'PENDING' } : null));
    expect(await startTwins(config)).toBe(2);
    expect(h.start.mock.calls.map(([, opts]) => (opts as { workflowID: string }).workflowID)).toEqual(['twin-print-1-p1s-04', 'twin-finish-1-glue-01']);
  });

  it('starts twins again whenever a fleet changes', () => {
    followFleets(config);
    expect(h.on).toHaveBeenCalledWith('machine.line.>', expect.any(Function));
  });
});
