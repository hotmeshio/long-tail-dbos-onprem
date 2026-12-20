import type { LTBrokerConfig } from '@hotmeshio/long-tail';
import { describe, expect, it } from 'vitest';

import { FLEET_ORDER, GANTRY_COMMANDS, PRINTER_COMMANDS, STATION_COMMANDS, siteFleets } from '../../../src/fleets';
import { FLEET, ROLE, WORKFLOW } from '../../../src/modules/constants';
import { rowOpNames } from '../../helpers/row-ops';

const SITE = { siteId: 'site-1', roots: { spec: 'acme/v1', printer: 'line/v1' }, timezone: 'America/Chicago' };
const opsOf = (commands: { own: readonly { op: string }[] }) => commands.own.map(({ op }) => op);
const governor: LTBrokerConfig = { name: 'printing', run: async () => undefined };
const fleets = siteFleets(SITE, { [FLEET.PRINTER]: [governor] });
const fleet = (fleetId: string) => fleets.find((each) => each.fleetId === fleetId)!;
const codecOf = (fleetId: string) => (fleet(fleetId).codec as (f: unknown) => any)({ siteId: SITE.siteId, fleetId, machines: [] });

describe('siteFleets', () => {
  it('declares one cell per kind of machine, staged in the order a unit meets them', () => {
    expect(FLEET_ORDER).toEqual([FLEET.PRINTER, FLEET.GANTRY, FLEET.COVERER, FLEET.TRIMMER]);
    expect(fleets.map((each) => [each.fleetId, each.stage])).toEqual(FLEET_ORDER.map((fleetId, i) => [fleetId, i + 1]));
  });

  it('seeds each fleet empty for the registry to own, its machines joining through provisionMachine', () => {
    for (const each of fleets) expect(each).toMatchObject({ siteId: 'site-1', machines: [], reset: false, provision: WORKFLOW.PROVISION_MACHINE });
  });

  it('names the tags each fleet\'s rows carry from the registry, and what no two machines may share', () => {
    expect(fleet(FLEET.PRINTER)).toMatchObject({ facets: ['line', 'cell', 'position', 'model', 'filament', 'nozzle'], unique: [['line', 'position']] });
    expect(fleet(FLEET.GANTRY)).toMatchObject({ facets: ['line', 'cell', 'plateType'], unique: [['line']] });
    expect(fleet(FLEET.TRIMMER)).toMatchObject({ facets: ['line', 'cell'] });
    expect(fleet(FLEET.TRIMMER)).not.toHaveProperty('unique');
  });

  it('names the queues each cell takes work from, and binds governors to their fleet', () => {
    expect(fleet(FLEET.TRIMMER).roles).toEqual({ receivers: [ROLE.TRIMMING] });
    expect(fleet(FLEET.GANTRY).roles).toEqual({ receivers: [ROLE.HARVESTING, ROLE.PLATING] });
    expect(fleet(FLEET.PRINTER).governors).toEqual([governor]);
    expect(fleet(FLEET.GANTRY)).not.toHaveProperty('governors');
  });

  it('gives each fleet the commands its family declares, and only the printers control ops', () => {
    expect(rowOpNames(codecOf(FLEET.PRINTER))).toEqual(opsOf(PRINTER_COMMANDS));
    expect(rowOpNames(codecOf(FLEET.GANTRY))).toEqual(opsOf(GANTRY_COMMANDS));
    for (const station of [FLEET.COVERER, FLEET.TRIMMER]) {
      expect(rowOpNames(codecOf(station))).toEqual(opsOf(STATION_COMMANDS));
      expect(codecOf(station).controlOps).toEqual([]);
    }
    expect(codecOf(FLEET.PRINTER).controlOps).toEqual(PRINTER_COMMANDS.controls.map(({ op }) => op));
  });
});
