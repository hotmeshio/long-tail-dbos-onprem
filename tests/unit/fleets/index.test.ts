import { describe, expect, it } from 'vitest';

import { GANTRY_COMMANDS, PRINTER_COMMANDS, STATION_COMMANDS, fleetCodecs } from '../../../src/fleets';
import { FLEET } from '../../../src/modules/constants';
import { rowOpNames } from '../../helpers/row-ops';

const SITE = 'site-1';
const opsOf = (commands: { own: readonly { op: string }[] }) => commands.own.map(({ op }) => op);

describe('fleetCodecs', () => {
  const codecs = fleetCodecs(SITE, 'line/v1', 'America/Chicago');
  const codecOf = (fleetId: string) => codecs[`${SITE}/${fleetId}`]({ siteId: SITE, fleetId, machines: [] });

  it('keys one codec to each fleet of the site', () => {
    expect(Object.keys(codecs).sort()).toEqual([`${SITE}/${FLEET.GANTRY}`, `${SITE}/${FLEET.PRINTER}`, `${SITE}/${FLEET.STATION}`].sort());
  });

  it('gives each fleet the commands its family declares', () => {
    expect(rowOpNames(codecOf(FLEET.PRINTER))).toEqual(opsOf(PRINTER_COMMANDS));
    expect(rowOpNames(codecOf(FLEET.GANTRY))).toEqual(opsOf(GANTRY_COMMANDS));
    expect(rowOpNames(codecOf(FLEET.STATION))).toEqual(opsOf(STATION_COMMANDS));
  });

  it('gives only the printers control ops', () => {
    expect(codecOf(FLEET.PRINTER).controlOps).toEqual(PRINTER_COMMANDS.controls.map(({ op }) => op));
    expect(codecOf(FLEET.GANTRY).controlOps).toEqual([]);
    expect(codecOf(FLEET.STATION).controlOps).toEqual([]);
  });
});
