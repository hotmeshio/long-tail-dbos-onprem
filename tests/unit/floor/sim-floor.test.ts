import { describe, expect, it } from 'vitest';

import { readCubby, simFloor, simPrinters } from '../../../src/floor/sim-floor';
import { FLEET } from '../../../src/modules/constants';

const service = (name: string, port: number) => `  printer-${name.toLowerCase()}:
    image: onprem-simulator
    ports:
      - '${port}:8883'
    environment:
      SIM_ROLE: printer
      SIM_PRINTER: ${name}
`;
const COMPOSE = `services:\n${service('acme-0-L-0-0', 9100)}${service('acme-0-R-0-0', 9101)}${service('acme-0-L-0-1', 9106)}`;
const OPTIONS = { host: '10.0.0.9', line: 'cell-0', gantry: 'gantry-01', covering: 'gluer-01', trimming: 'trimmer-01' };

describe('readCubby', () => {
  it('reads a cubby name as its site and rack place, and nothing else', () => {
    expect(readCubby('acme-0-R-2-16')).toEqual({ siteId: 'acme', cubby: { row: 2, column: 16, side: 1 } });
    expect(readCubby('gantry-01')).toBeNull();
  });
});

describe('simPrinters', () => {
  it('reads each printer service with the host port of its broker', () => {
    expect(simPrinters(COMPOSE).map(({ name, port }) => [name, port])).toEqual([['acme-0-L-0-0', 9100], ['acme-0-R-0-0', 9101], ['acme-0-L-0-1', 9106]]);
  });

  it('throws on a printer with no published broker', () => {
    expect(() => simPrinters('    environment:\n      SIM_PRINTER: acme-0-L-0-0\n')).toThrow('printer acme-0-L-0-0 has no cubby name or no published broker port');
  });
});

describe('simFloor', () => {
  it('names each printer by its cubby under {site}, at the position of its rack place, beside the gantry and the two stations', () => {
    const floor = simFloor(COMPOSE, OPTIONS);
    expect(floor.siteId).toBe('acme');
    expect(floor.machines.map((m) => [m.fleetId, m.machineId, m.position ?? null])).toEqual([
      [FLEET.PRINTER, '{site}-0-L-0-0', 1], [FLEET.PRINTER, '{site}-0-R-0-0', 2], [FLEET.PRINTER, '{site}-0-L-0-1', 7],
      [FLEET.GANTRY, 'gantry-01', null], [FLEET.COVERER, 'gluer-01', null], [FLEET.TRIMMER, 'trimmer-01', null],
    ]);
    expect(floor.machines.every((m) => m.line === 'cell-0' && m.serialNumber === m.machineId)).toBe(true);
  });

  it('bases each printer\'s FTPS port on its rack position when the simulator serves FTPS', () => {
    expect(simFloor(COMPOSE, { ...OPTIONS, ftpsBase: 9400 }).env).toMatchObject({ BAMBU_FTPS: 'on', BAMBU_FTPS_PORTS: '*:9399+' });
  });

  it('points the site at the simulator by rack position, naming no site, and no FTPS', () => {
    expect(simFloor(COMPOSE, OPTIONS).env).toEqual({
      SITE_ID: 'acme', LINES: 'cell-0', SITE_FLOOR: 'file', BAMBU_HOSTS: '*:10.0.0.9',
      BAMBU_MQTT_PORTS: '*:9099+', BAMBU_ACCESS_CODES: '*:10000000+', BAMBU_FTPS: 'off',
    });
  });

  it('names each printer\'s broker port when they do not follow rack positions', () => {
    const uneven = `services:\n${service('acme-0-L-0-0', 9100)}${service('acme-0-R-0-0', 9200)}`;
    expect(simFloor(uneven, OPTIONS).env.BAMBU_MQTT_PORTS).toBe('acme-0-L-0-0:9100,acme-0-R-0-0:9200');
  });
});
