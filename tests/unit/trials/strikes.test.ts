import { describe, expect, it } from 'vitest';

import { AREA, PRINTER_FAULT, STATION_FAULT, faultsOf, roll, strikes } from '../../../src/trials';
import { striking, trialProgram } from '../../helpers/trial-program';

const UNIT = { unitId: 'T-1-A-1', attempt: 1 };

describe('roll', () => {
  it('gives the same number in [0, 1) for the same text, and another for other text', () => {
    expect(roll('seed|printer|T-1-A-1|1|')).toBe(roll('seed|printer|T-1-A-1|1|'));
    expect(roll('a')).not.toBe(roll('b'));
    for (const text of ['', 'x', 'T-1-A-1', '9'.repeat(200)]) {
      expect(roll(text)).toBeGreaterThanOrEqual(0);
      expect(roll(text)).toBeLessThan(1);
    }
  });
});

describe('strikes', () => {
  it('strikes the programmed kind at 100% and nothing at 0%', () => {
    expect(strikes(striking(AREA.PRINTER, PRINTER_FAULT.FAILED), AREA.PRINTER, UNIT)).toBe(PRINTER_FAULT.FAILED);
    expect(strikes(trialProgram(), AREA.PRINTER, UNIT)).toBeNull();
  });

  it('strikes only within the faulted tries and on a first visit', () => {
    const program = striking(AREA.STATION, STATION_FAULT.ABORTED, { faultAttempts: 2 });
    expect(strikes(program, AREA.STATION, { ...UNIT, attempt: 2, visit: 1, process: 'trimming' })).toBe(STATION_FAULT.ABORTED);
    expect(strikes(program, AREA.STATION, { ...UNIT, attempt: 3, visit: 1, process: 'trimming' })).toBeNull();
    expect(strikes(program, AREA.STATION, { ...UNIT, visit: 2, process: 'trimming' })).toBeNull();
  });

  it('strikes a station fault only at the station the program names', () => {
    const base = striking(AREA.STATION, STATION_FAULT.QUALITY_FAIL);
    const program = { ...base, station: { ...base.station, at: 'covering' as const } };
    expect(strikes(program, AREA.STATION, { ...UNIT, process: 'covering' })).toBe(STATION_FAULT.QUALITY_FAIL);
    expect(strikes(program, AREA.STATION, { ...UNIT, process: 'trimming' })).toBeNull();
  });

  it('picks one of the area\'s kinds for any, the same way each time', () => {
    const program = striking(AREA.STATION, 'any');
    const kinds = faultsOf(AREA.STATION).map((fault) => fault.id);
    const picked = program.units.map((unitId) => strikes(program, AREA.STATION, { unitId, attempt: 1, process: 'trimming' }));
    for (const kind of picked) expect(kinds).toContain(kind);
    expect(program.units.map((unitId) => strikes(program, AREA.STATION, { unitId, attempt: 1, process: 'trimming' }))).toEqual(picked);
  });

  it('strikes about as often as the rate says, and the same tries for the same seed', () => {
    const program = { ...striking(AREA.PRINTER, PRINTER_FAULT.FAILED), printer: { rate: 25, kind: PRINTER_FAULT.FAILED, onPause: 'resume' as const } };
    const tries = Array.from({ length: 2000 }, (_, i) => ({ unitId: `U-${i}`, attempt: 1 }));
    const struck = tries.filter((tried) => strikes(program, AREA.PRINTER, tried)).length;
    expect(struck / tries.length).toBeGreaterThan(0.2);
    expect(struck / tries.length).toBeLessThan(0.3);
    expect(tries.filter((tried) => strikes(program, AREA.PRINTER, tried)).length).toBe(struck);
    expect(tries.filter((tried) => strikes({ ...program, seed: 8 }, AREA.PRINTER, tried)).map((t) => t.unitId))
      .not.toEqual(tries.filter((tried) => strikes(program, AREA.PRINTER, tried)).map((t) => t.unitId));
  });
});
