import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { AREA, AREAS, FAULTS, PACK_RETURN, faultsOf } from '../../../src/trials';

const MOCK: Record<string, string[]> = {
  [AREA.PRINTER]: ['mock/machines/printer.ts'],
  [AREA.GANTRY]: ['mock/machines/gantry.ts', 'mock/machines/gantry-work.ts'],
  [AREA.STATION]: ['mock/machines/station.ts'],
  [AREA.PACKAGING]: ['src/brokers/crew/pack-units.ts'],
};

describe('the fault catalog', () => {
  it('names each fault once, in an area, and says what it sends, does and brings back', () => {
    expect(new Set(FAULTS.map((fault) => `${fault.area}:${fault.id}`)).size).toBe(FAULTS.length);
    for (const fault of FAULTS) {
      expect(AREAS).toContain(fault.area);
      for (const field of [fault.label, fault.emits, fault.impact, fault.route, fault.recovery]) expect(field).toBeTruthy();
    }
    for (const area of AREAS) expect(faultsOf(area).length).toBeGreaterThan(0);
  });

  it('has every machine fault played by its mock machine', () => {
    for (const area of [AREA.PRINTER, AREA.GANTRY, AREA.STATION]) {
      const source = MOCK[area].map((file) => readFileSync(join(process.cwd(), file), 'utf8')).join('\n');
      const constant = { [AREA.PRINTER]: 'PRINTER_FAULT', [AREA.GANTRY]: 'GANTRY_FAULT', [AREA.STATION]: 'STATION_FAULT' }[area];
      const played = [...source.matchAll(new RegExp(`${constant}\\.([A-Z_]+)`, 'g'))].map((match) => match[1]);
      expect(new Set(played).size, `${MOCK[area].join(', ')} play each ${area} fault`).toBe(faultsOf(area).length);
    }
  });

  it('suggests a step for every reason the packer gives', () => {
    for (const fault of faultsOf(AREA.PACKAGING)) expect(PACK_RETURN).toHaveProperty(fault.id);
  });
});
