import { describe, expect, it } from 'vitest';

import { FLEET_RECEIVERS, tutorialFloor, tutorialMachinesOf } from '../../../src/floor/tutorial-floor';
import { FLEET, PROCESS, ROLE } from '../../../src/modules/constants';
import { LINE, MANUAL_CELL } from '../../../src/modules/manual-line';

const inFleet = (fleetId: string) => tutorialFloor.filter((entry) => entry.fleetId === fleetId).map((entry) => entry.machine);
const allPrinters = inFleet(FLEET.PRINTER);
const printers = allPrinters.filter((machine) => machine.line !== LINE.MANUAL);
const manualPrinters = allPrinters.filter((machine) => machine.line === LINE.MANUAL);
const stations = [FLEET.MOUNTER, FLEET.EDGER, FLEET.INSPECTOR].flatMap(inFleet);

describe('tutorialFloor', () => {
  it('runs four printers, one gantry and three stations on the automated line, and four printers on the manual line', () => {
    expect(tutorialFloor.map((entry) => entry.machine.machineId)).toEqual([
      'p1s-01', 'p1s-02', 'p1s-03', 'p1s-04', 'gantry-01', 'mount-01', 'edge-01', 'inspect-01', 'p1s-05', 'p1s-06', 'p1s-07', 'p1s-08',
    ]);
    expect(printers.map((machine) => machine.line)).toEqual([LINE.AUTOMATED, LINE.AUTOMATED, LINE.AUTOMATED, LINE.AUTOMATED]);
  });

  it('puts the manual line in its own cell, its printers in their own row from position 1', () => {
    expect(manualPrinters.map((machine) => machine.address)).toEqual(['PRN-005', 'PRN-006', 'PRN-007', 'PRN-008']);
    expect(manualPrinters.map((machine) => machine.attributes?.position)).toEqual([1, 2, 3, 4]);
    expect(manualPrinters.map((machine) => machine.attributes?.cell)).toEqual([MANUAL_CELL, MANUAL_CELL, MANUAL_CELL, MANUAL_CELL]);
  });

  it('holds as many printers on each line as it is asked for, the first eight keeping their ids as the lines grow', () => {
    const big = tutorialMachinesOf(50).filter((machine) => machine.fleetId === FLEET.PRINTER);
    const automated = big.filter((machine) => machine.line !== LINE.MANUAL);
    const manual = big.filter((machine) => machine.line === LINE.MANUAL);
    expect(big).toHaveLength(100);
    expect(new Set(big.map((machine) => machine.machineId)).size).toBe(100);
    expect(automated.slice(3, 6).map((machine) => [machine.machineId, machine.position])).toEqual([['p1s-04', 4], ['p1s-09', 5], ['p1s-11', 6]]);
    expect(automated[49]).toMatchObject({ machineId: 'p1s-99', position: 50 });
    expect(manual.slice(3, 5).map((machine) => [machine.machineId, machine.position])).toEqual([['p1s-08', 4], ['p1s-10', 5]]);
    expect(manual[49]).toMatchObject({ machineId: 'p1s-100', serialNumber: 'PRN-0100', position: 50 });
  });

  it('gives a printer the same id however far its line grows', () => {
    const ids = (perLine: number) => tutorialMachinesOf(perLine).filter((machine) => machine.fleetId === FLEET.PRINTER).map((machine) => `${machine.line ?? LINE.AUTOMATED}:${machine.position}:${machine.machineId}`);
    const fifty = ids(50);
    expect(ids(51).filter((id) => fifty.includes(id))).toHaveLength(100);
    expect(ids(4)).toEqual(ids(50).filter((id) => Number(id.split(':')[1]) <= 4));
  });

  it('names every machine once', () => {
    const ids = tutorialFloor.map((entry) => entry.machine.machineId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('puts each machine in the role of its fleet', () => {
    expect(printers.map((machine) => machine.role)).toEqual([ROLE.PRINTER, ROLE.PRINTER, ROLE.PRINTER, ROLE.PRINTER]);
    expect(inFleet(FLEET.GANTRY).map((machine) => machine.role)).toEqual([ROLE.GANTRY]);
    expect(stations.map((machine) => machine.role)).toEqual([ROLE.STATION, ROLE.STATION, ROLE.STATION]);
  });

  it('sets the printers in a row, each at its own position with its own serial', () => {
    expect(printers.map((machine) => machine.address)).toEqual(['PRN-001', 'PRN-002', 'PRN-003', 'PRN-004']);
    expect(printers.map((machine) => machine.attributes?.position)).toEqual([1, 2, 3, 4]);
  });

  it('names each station on the wire by its own UUID', () => {
    expect(stations.map((machine) => machine.address)).toEqual([
      '448d15be-e04b-4cdc-9900-043b21b634b3', 'c709ebb8-f0d3-4313-a781-b455b29d5db0', 'f7a17f67-15f4-422f-a12e-ee91119604d3',
    ]);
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
      [PROCESS.MOUNTING, { 'REC-MOUNT-STD': ['1'] }],
      [PROCESS.EDGING, { 'REC-EDGE-STD': ['1'] }],
      [PROCESS.INSPECTING, { 'REC-INSPECT-STD': ['1'] }],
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
      [FLEET.PRINTER]: [ROLE.PRINTING],
      [FLEET.GANTRY]: [ROLE.HARVESTING, ROLE.PLATING],
      [FLEET.MOUNTER]: [ROLE.MOUNTING],
      [FLEET.EDGER]: [ROLE.EDGING],
      [FLEET.INSPECTOR]: [ROLE.INSPECTING],
    });
  });

  it('covers every fleet on the floor', () => {
    for (const entry of tutorialFloor) expect(FLEET_RECEIVERS[entry.fleetId]).toBeTruthy();
  });
});
