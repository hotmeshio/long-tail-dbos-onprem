import { describe, expect, it } from 'vitest';

import { FLEET_RECEIVERS, GANTRY_UUID, tutorialFloor, tutorialMachinesOf } from '../../../src/floor/tutorial-floor';
import { FLEET, PROCESS, ROLE } from '../../../src/modules/constants';
import { LINE, MANUAL_CELL } from '../../../src/modules/manual-line';

const inFleet = (fleetId: string) => tutorialFloor.filter((entry) => entry.fleetId === fleetId).map((entry) => entry.machine);
const printers = inFleet(FLEET.PRINTER).filter((machine) => machine.line !== LINE.MANUAL);
const manualPrinters = tutorialMachinesOf(4, true).filter((machine) => machine.line === LINE.MANUAL);
const stations = [FLEET.COVERER, FLEET.TRIMMER].flatMap(inFleet);

describe('tutorialFloor', () => {
  it('runs four printers, one gantry and two stations on the automated line, and the manual line only when LINES names it', () => {
    expect(tutorialMachinesOf(4).map((machine) => machine.machineId)).toEqual(['p1s-01', 'p1s-02', 'p1s-03', 'p1s-04', 'gantry-01', 'cover-01', 'trim-01']);
    expect(tutorialFloor.filter((entry) => entry.machine.line === LINE.MANUAL)).toHaveLength(4);
    expect(printers.map((machine) => machine.line)).toEqual([LINE.AUTOMATED, LINE.AUTOMATED, LINE.AUTOMATED, LINE.AUTOMATED]);
  });

  it('puts the manual line in its own cell, its printers in their own row from position 1', () => {
    expect(manualPrinters.map((machine) => machine.serialNumber)).toEqual(['PRN-005', 'PRN-006', 'PRN-007', 'PRN-008']);
    expect(manualPrinters.map((machine) => machine.position)).toEqual([1, 2, 3, 4]);
    expect(manualPrinters.map((machine) => machine.cell)).toEqual([MANUAL_CELL, MANUAL_CELL, MANUAL_CELL, MANUAL_CELL]);
  });

  it('holds as many printers on each line as it is asked for, the first eight keeping their ids as the lines grow', () => {
    const big = tutorialMachinesOf(50, true).filter((machine) => machine.fleetId === FLEET.PRINTER);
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
    const ids = (perLine: number) => tutorialMachinesOf(perLine, true).filter((machine) => machine.fleetId === FLEET.PRINTER).map((machine) => `${machine.line ?? LINE.AUTOMATED}:${machine.position}:${machine.machineId}`);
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
    expect(stations.map((machine) => machine.role)).toEqual([ROLE.STATION, ROLE.STATION]);
  });

  it('sets the printers in a row, each at its own position with its own serial', () => {
    expect(printers.map((machine) => machine.address)).toEqual(['PRN-001', 'PRN-002', 'PRN-003', 'PRN-004']);
    expect(printers.map((machine) => machine.attributes?.position)).toEqual([1, 2, 3, 4]);
  });

  it('names the gantry and each station on the wire by its own UUID', () => {
    expect(inFleet(FLEET.GANTRY).map((machine) => machine.address)).toEqual([GANTRY_UUID]);
    expect(stations.map((machine) => machine.address)).toEqual(['448d15be-e04b-4cdc-9900-043b21b634b3', 'c709ebb8-f0d3-4313-a781-b455b29d5db0']);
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
      [PROCESS.COVERING, { 'REC-COVER-STD': ['1'] }],
      [PROCESS.TRIMMING, { 'REC-TRIM-STD': ['1'] }],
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
      [FLEET.COVERER]: [ROLE.COVERING],
      [FLEET.TRIMMER]: [ROLE.TRIMMING],
    });
  });

  it('covers every fleet on the floor', () => {
    for (const entry of tutorialFloor) expect(FLEET_RECEIVERS[entry.fleetId]).toBeTruthy();
  });
});
