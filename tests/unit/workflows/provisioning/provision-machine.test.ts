import { DBOS } from '@dbos-inc/dbos-sdk';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import * as fleetActivities from '../../../../src/activities/machines/fleet';
import { FLEET, PROCESS } from '../../../../src/modules/constants';
import { gantryTwinWorkflow } from '../../../../src/workflows/twins/gantry/gantry-twin';
import { printerTwinWorkflow } from '../../../../src/workflows/twins/printer/printer-twin';
import { provisionMachine } from '../../../../src/workflows/provisioning/provision-machine';
import { stationTwinWorkflow } from '../../../../src/workflows/twins/station/station-twin';
import * as twinRuns from '../../../../src/workflows/twins/twin-runs';

const startTwin = vi.hoisted(() => vi.fn());
vi.mock('@dbos-inc/dbos-sdk', () => ({
  DBOS: { registerWorkflow: vi.fn((fn: unknown) => fn), startWorkflow: vi.fn(() => startTwin) },
}));
vi.mock('../../../../src/lib/durable', () => ({ proxySteps: vi.fn((activities: unknown) => activities) }));
vi.mock('../../../../src/activities/machines/fleet', () => ({ addMachine: vi.fn() }));
vi.mock('../../../../src/workflows/twins/printer/printer-twin', () => ({ printerTwinWorkflow: vi.fn() }));
vi.mock('../../../../src/workflows/twins/gantry/gantry-twin', () => ({ gantryTwinWorkflow: vi.fn() }));
vi.mock('../../../../src/workflows/twins/station/station-twin', () => ({ stationTwinWorkflow: vi.fn() }));
vi.mock('../../../../src/workflows/twins/twin-runs', () => ({ readTwinSeat: vi.fn() }));

const startWorkflow = DBOS.startWorkflow as unknown as Mock;
const addMachine = vi.mocked(fleetActivities.addMachine);
const readTwinSeat = vi.mocked(twinRuns.readTwinSeat);

const added = (fleetId: string, machineId: string, serialNumber: string, extra: Record<string, unknown> = {}) => ({
  siteId: 'site-1',
  fleetId,
  machineId,
  serialNumber,
  process: PROCESS.PRINT,
  attributes: {},
  printTimeout: '4h',
  moveTimeout: '10m',
  ...extra,
}) as Awaited<ReturnType<typeof fleetActivities.addMachine>>;

const PRINTER = { fleetId: FLEET.PRINTER, machineId: 'p1s-03', serialNumber: 'PRN-003', position: 3 };

beforeEach(() => {
  for (const mock of [startWorkflow, startTwin, addMachine, readTwinSeat]) mock.mockReset();
  startWorkflow.mockReturnValue(startTwin);
  addMachine.mockResolvedValue(added(FLEET.PRINTER, 'p1s-03', 'PRN-003', { line: 'line-01', attributes: { model: 'P1S', filament: 'PLA', nozzle: '0.6', position: 3 } }));
  readTwinSeat.mockResolvedValue({ workflowID: 'twin-p1s-03', generation: 0, running: false });
});

describe('provisionMachine', () => {
  it('adds the machine to its fleet, then starts its first twin', async () => {
    expect(await provisionMachine(PRINTER)).toEqual({ machineId: 'p1s-03', serialNumber: 'PRN-003', twin: 'twin-p1s-03', started: true });
    expect(addMachine.mock.calls[0][0]).toBe(FLEET.PRINTER);
    expect(startWorkflow).toHaveBeenCalledWith(printerTwinWorkflow, { workflowID: 'twin-p1s-03' });
    expect(startTwin).toHaveBeenCalledWith({
      siteId: 'site-1',
      fleetId: FLEET.PRINTER,
      machineId: 'p1s-03',
      serialNumber: 'PRN-003',
      generation: 0,
      printTimeout: '4h',
    });
    expect(addMachine.mock.invocationCallOrder[0]).toBeLessThan(readTwinSeat.mock.invocationCallOrder[0]);
  });

  it('starts a manual line printer plateless: it prints on its own bed and is harvested by hand', async () => {
    addMachine.mockResolvedValue(added(FLEET.PRINTER, 'p1s-05', 'PRN-005', { line: 'line-02', attributes: { model: 'P1S', position: 1 } }) as never);
    await provisionMachine(PRINTER);
    expect(startTwin).toHaveBeenCalledWith(expect.objectContaining({ machineId: 'p1s-05', plateless: true }));
  });

  it('keeps the twin that is running', async () => {
    readTwinSeat.mockResolvedValue({ workflowID: 'twin-p1s-03-g2', generation: 2, running: true });
    expect(await provisionMachine(PRINTER)).toEqual({ machineId: 'p1s-03', serialNumber: 'PRN-003', twin: 'twin-p1s-03-g2', started: false });
    expect(startWorkflow).not.toHaveBeenCalled();
  });

  it('starts the next twin for a machine whose twin has ended', async () => {
    readTwinSeat.mockResolvedValue({ workflowID: 'twin-p1s-03-g1', generation: 1, running: false });
    expect(await provisionMachine(PRINTER)).toMatchObject({ twin: 'twin-p1s-03-g1', started: true });
    expect(startWorkflow).toHaveBeenCalledWith(printerTwinWorkflow, { workflowID: 'twin-p1s-03-g1' });
    expect(startTwin.mock.calls[0][0]).toMatchObject({ machineId: 'p1s-03', generation: 1 });
  });

  it('starts a gantry twin with its move timeout and its plate type', async () => {
    addMachine.mockResolvedValue(added(FLEET.GANTRY, 'gantry-01', 'gantry-01', { attributes: { position: 0 } }));
    readTwinSeat.mockResolvedValue({ workflowID: 'twin-gantry-01', generation: 0, running: false });
    await provisionMachine({ fleetId: FLEET.GANTRY, machineId: 'gantry-01' });
    expect(startWorkflow).toHaveBeenCalledWith(gantryTwinWorkflow, { workflowID: 'twin-gantry-01' });
    expect(startTwin.mock.calls[0][0]).toMatchObject({ machineId: 'gantry-01', generation: 0, position: 0, moveTimeout: '10m', plateType: 'textured-pei', sync: true });
  });

  it('starts a station twin with the step it works', async () => {
    addMachine.mockResolvedValue(added(FLEET.TRIMMER, 'trim-01', 'trim-01', { process: PROCESS.TRIMMING }));
    readTwinSeat.mockResolvedValue({ workflowID: 'twin-trim-01', generation: 0, running: false });
    await provisionMachine({ data: { fleetId: FLEET.TRIMMER, machineId: 'trim-01', process: PROCESS.TRIMMING, recipe: 'edge-insole' } });
    expect(startWorkflow).toHaveBeenCalledWith(stationTwinWorkflow, { workflowID: 'twin-trim-01' });
    expect(startTwin.mock.calls[0][0]).toMatchObject({ machineId: 'trim-01', generation: 0, process: PROCESS.TRIMMING });
  });

  it('throws when the machine cannot join its fleet, and starts no twin', async () => {
    addMachine.mockRejectedValue(new Error('registry refused'));
    await expect(provisionMachine(PRINTER)).rejects.toThrow('registry refused');
    expect(startWorkflow).not.toHaveBeenCalled();
  });
});
