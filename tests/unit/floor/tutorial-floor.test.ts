import { describe, expect, it } from 'vitest';

import { FLEET_RECEIVERS, tutorialFloor } from '../../../src/floor/tutorial-floor';
import { FLEET, PROCESS, ROLE } from '../../../src/modules/constants';

const inFleet = (fleetId: string) => tutorialFloor.filter((entry) => entry.fleetId === fleetId).map((entry) => entry.machine);
const printers = inFleet(FLEET.PRINTERS);
const stations = inFleet(FLEET.STATIONS);

describe('tutorialFloor', () => {
  it('runs three printers, one gantry and three stations', () => {
    expect(tutorialFloor.map((entry) => entry.machine.machineId)).toEqual([
      'p1s-01', 'p1s-02', 'p1s-03', 'gantry-01', 'edge-01', 'mount-01', 'inspect-01',
    ]);
  });

  it('names every machine once', () => {
    const ids = tutorialFloor.map((entry) => entry.machine.machineId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('puts each machine in the role of its fleet', () => {
    expect(printers.map((machine) => machine.role)).toEqual([ROLE.PRINTERS, ROLE.PRINTERS, ROLE.PRINTERS]);
    expect(inFleet(FLEET.GANTRY).map((machine) => machine.role)).toEqual([ROLE.GANTRY]);
    expect(stations.map((machine) => machine.role)).toEqual([ROLE.STATIONS, ROLE.STATIONS, ROLE.STATIONS]);
  });

  it('sets the printers in a row, each at its own position with its own serial', () => {
    expect(printers.map((machine) => machine.address)).toEqual(['PRN-001', 'PRN-002', 'PRN-003']);
    expect(printers.map((machine) => machine.attributes?.position)).toEqual([1, 2, 3]);
  });

  it('declares what each printer can print', () => {
    for (const machine of printers) {
      expect(machine.process).toBe(PROCESS.PRINT);
      expect(machine.attributes).toMatchObject({ model: 'P1S', filament: 'PLA', nozzle: '0.4' });
      expect(machine.recipes).toEqual({ 'print-file': ['1'] });
      expect(machine.requireArtifact).toBe(true);
    }
  });

  it('moves plates with the gantry', () => {
    const [gantry] = inFleet(FLEET.GANTRY);
    expect(gantry).toMatchObject({ process: PROCESS.MOVE, recipes: { 'move-plate': ['1'] } });
  });

  it('gives each station one process and one recipe', () => {
    expect(stations.map((machine) => [machine.process, machine.recipes])).toEqual([
      [PROCESS.EDGING, { 'RCP-EDGE-A': ['1'] }],
      [PROCESS.MOUNTING, { 'RCP-MOUNT-A': ['1'] }],
      [PROCESS.INSPECTING, { 'RCP-INSPECT-A': ['1'] }],
    ]);
  });

  it('gives every machine a cycle time and a reason it rejects with', () => {
    for (const { machine } of tutorialFloor) {
      expect(machine.cycleSec).toBeGreaterThan(0);
      expect(machine.rejectReason).toBeTruthy();
    }
  });
});

describe('FLEET_RECEIVERS', () => {
  it('names the queues each fleet takes work from', () => {
    expect(FLEET_RECEIVERS).toEqual({
      [FLEET.PRINTERS]: [ROLE.PRINTING],
      [FLEET.GANTRY]: [ROLE.HARVESTING, ROLE.PLATING],
      [FLEET.STATIONS]: [ROLE.EDGING, ROLE.MOUNTING, ROLE.INSPECTING],
    });
  });

  it('covers every fleet on the floor', () => {
    for (const entry of tutorialFloor) expect(FLEET_RECEIVERS[entry.fleetId]).toBeTruthy();
  });
});
