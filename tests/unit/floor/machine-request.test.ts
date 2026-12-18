import { describe, expect, it } from 'vitest';

import { defineMachine, type MachineRequest } from '../../../src/floor/machine-request';
import { FLEET, PLATE_TYPE_DEFAULT, PROCESS, ROLE } from '../../../src/modules/constants';

const printer = (overrides: Partial<MachineRequest> = {}): MachineRequest => ({
  fleetId: FLEET.PRINTER, machineId: 'p1s-04', position: 4, ...overrides,
});

describe('defineMachine', () => {
  it('defines a printer from its id and position', () => {
    const { fleetId, machine } = defineMachine(printer({ serialNumber: 'PRN-004' }));
    expect(fleetId).toBe(FLEET.PRINTER);
    expect(machine).toMatchObject({
      role: ROLE.PRINTER, machineId: 'p1s-04', address: 'PRN-004', process: PROCESS.PRINT,
      description: 'Frame printer 4', requireArtifact: true,
      attributes: { model: 'P1S', filament: 'PLA', nozzle: '0.4', position: 4 },
      line: 'line-01',
    });
  });

  it('places each machine in its fleet\'s cell unless the request names one, and reads its line and nozzle', () => {
    expect(defineMachine(printer({})).machine.attributes).toMatchObject({ cell: 'print', nozzle: '0.4' });
    expect(defineMachine(printer({ cell: 'addon', nozzle: '0.6', line: 'line-02' })).machine).toMatchObject({ line: 'line-02', attributes: { cell: 'addon', nozzle: '0.6' } });
    expect(defineMachine({ fleetId: FLEET.TRIMMER, machineId: 'trim-01', recipe: 'REC-TRIM-STD' }).machine.attributes).toEqual({ cell: 'finishing' });
  });

  it('reads empty text as absent', () => {
    const { machine } = defineMachine(printer({ serialNumber: '', description: '', model: '', filament: '' }));
    expect(machine.address).toBe('p1s-04');
    expect(machine.description).toBe('Frame printer 4');
    expect(machine.attributes).toMatchObject({ model: 'P1S', filament: 'PLA' });
  });

  it('keeps what the request says about a printer', () => {
    const { machine } = defineMachine(printer({ model: 'X1C', filament: 'PETG', lineId: 'line-02', description: 'Spare printer' }));
    expect(machine.attributes).toMatchObject({ model: 'X1C', filament: 'PETG' });
    expect(machine.line).toBe('line-02');
    expect(machine.description).toBe('Spare printer');
  });

  it('throws for a printer with no usable position', () => {
    expect(() => defineMachine(printer({ position: undefined }))).toThrow('needs a position');
    expect(() => defineMachine(printer({ position: 0 }))).toThrow('needs a position');
    expect(() => defineMachine(printer({ position: 1.5 }))).toThrow('needs a position');
  });

  it('defines the gantry', () => {
    const { machine } = defineMachine({ fleetId: FLEET.GANTRY, machineId: 'gantry-02', process: '', recipe: '' });
    expect(machine).toMatchObject({ role: ROLE.GANTRY, machineId: 'gantry-02', process: PROCESS.MOVE, recipes: { 'move-plate': ['1'] } });
    expect(machine.address).toBeUndefined();
  });

  it('leaves the gantry unpaced, one action at a time from its twin, with one plate type', () => {
    const { machine } = defineMachine({ fleetId: FLEET.GANTRY, machineId: 'gantry-02', process: '', recipe: '' });
    expect(machine).toMatchObject({ attributes: { plateType: PLATE_TYPE_DEFAULT } });
    expect(machine.paceBy).toBeUndefined();
    expect(defineMachine({ fleetId: FLEET.GANTRY, machineId: 'gantry-03', plateType: 'smooth-pei' }).machine.attributes).toEqual({ plateType: 'smooth-pei', cell: 'print' });
  });

  it('defines a station in its process\'s fleet, from its recipe', () => {
    const { machine } = defineMachine({ fleetId: FLEET.TRIMMER, machineId: 'trim-02', recipe: 'RCP-EDGE-B' });
    expect(machine).toMatchObject({
      role: ROLE.STATION, machineId: 'trim-02', process: PROCESS.TRIMMING, description: 'trimming station', recipes: { 'RCP-EDGE-B': ['1'] },
    });
    expect(defineMachine({ fleetId: FLEET.COVERER, machineId: 'mount-02', recipe: 'R' }).machine.process).toBe(PROCESS.COVERING);
  });

  it('throws for a station whose process is not its fleet\'s, or with no recipe', () => {
    const station: MachineRequest = { fleetId: FLEET.TRIMMER, machineId: 'trim-02' };
    expect(() => defineMachine({ ...station, process: PROCESS.COVERING, recipe: 'RCP' })).toThrow('works covering, but fleet trimmer works trimming');
    expect(() => defineMachine({ ...station, recipe: '' })).toThrow('needs a recipe');
  });

  it('puts every machine on the line it names, line-01 when it names none', () => {
    expect(defineMachine({ fleetId: FLEET.GANTRY, machineId: 'gantry-02', lineId: 'line-2' }).machine.line).toBe('line-2');
    expect(defineMachine({ fleetId: FLEET.TRIMMER, machineId: 'trim-02', recipe: 'R' }).machine.line).toBe('line-01');
  });

  it('throws for a missing id or an unknown fleet', () => {
    expect(() => defineMachine(printer({ machineId: '' }))).toThrow('needs a machineId');
    expect(() => defineMachine({ fleetId: 'lasers' as never, machineId: 'laser-01' })).toThrow('unknown fleet "lasers"');
  });
});
