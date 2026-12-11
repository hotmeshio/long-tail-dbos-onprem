import { Machines } from '@hotmeshio/long-tail';
import { describe, expect, it } from 'vitest';

import { siteBrokers } from '../../../src/brokers';
import { matchPrinting } from '../../../src/brokers/printing';
import { BROKER, FLEET, ROLE } from '../../../src/modules/constants';

const SITE = { siteId: 'site-1', lines: ['line-01'] };
const byName = (name: string) => siteBrokers(SITE).find((broker) => broker.name === name)!;

describe('siteBrokers', () => {
  it('runs the prioritizing, printing, gantry and intake brokers', () => {
    expect(siteBrokers(SITE).map((broker) => broker.name)).toEqual([BROKER.PRIORITIZING, BROKER.PRINTING, BROKER.GANTRY, BROKER.INTAKE]);
  });

  it('runs the prioritizing and printing brokers as the printer fleet of the site', () => {
    const fleet = Machines.controllerName('site-1', FLEET.PRINTER);
    expect(byName(BROKER.PRIORITIZING).executeAs).toBe(fleet);
    expect(byName(BROKER.PRINTING).executeAs).toBe(fleet);
    expect(siteBrokers({ siteId: 'site-2', lines: [] })[0].executeAs).toBe(Machines.controllerName('site-2', FLEET.PRINTER));
  });

  it('wakes each broker on the queues it reads', () => {
    expect(byName(BROKER.PRIORITIZING).roles).toEqual([ROLE.PRIORITIZING, ROLE.PRINTER]);
    expect(byName(BROKER.PRINTING).roles).toEqual([ROLE.PRINTING, ROLE.PRINTER]);
    expect(byName(BROKER.PRINTING).run).toBe(matchPrinting);
    expect(byName(BROKER.GANTRY).roles).toEqual([ROLE.HARVESTING, ROLE.PLATING, ROLE.GANTRY]);
  });

  it('runs the conveyor and the crew only for a site playing the mock floor, each on its queues and a timer', () => {
    expect(siteBrokers(SITE).map((broker) => broker.name)).not.toContain(BROKER.CONVEYOR);
    const brokers = siteBrokers({ ...SITE, conveyor: { mqttUrl: 'mqtt://localhost:1883', minAgeSeconds: 30 } });
    const conveyor = brokers.find((broker) => broker.name === BROKER.CONVEYOR)!;
    expect(brokers.map((broker) => broker.name)).toEqual([
      BROKER.PRIORITIZING, BROKER.PRINTING, BROKER.GANTRY, BROKER.INTAKE, BROKER.CONVEYOR, BROKER.PACKING, BROKER.REVIEWING, BROKER.SERVICING,
    ]);
    expect(conveyor).toMatchObject({ roles: [ROLE.MOUNTING, ROLE.EDGING, ROLE.INSPECTING, ROLE.TRIALS], every: '5s' });
    expect(conveyor.executeAs).toBeUndefined();
    const crew = (name: string) => brokers.find((broker) => broker.name === name)!;
    expect(crew(BROKER.PACKING)).toMatchObject({ roles: [ROLE.PACKAGING, ROLE.COLLATING, ROLE.TRIALS], every: '5s' });
    expect(crew(BROKER.REVIEWING)).toMatchObject({ roles: [ROLE.REVIEWER, ROLE.TRIALS], every: '5s' });
    expect(crew(BROKER.SERVICING)).toMatchObject({ roles: [ROLE.PRINT_SERVICING, ROLE.GANTRY_SERVICING, ROLE.STATION_SERVICING, ROLE.TRIALS], every: '5s' });
    expect(siteBrokers(SITE).map((broker) => broker.name)).not.toContain(BROKER.PACKING);
  });

  it('leaves the gantry and intake brokers on their own bots, intake on an interval', () => {
    expect(byName(BROKER.GANTRY).executeAs).toBeUndefined();
    expect(byName(BROKER.INTAKE)).toMatchObject({ every: '15s' });
    expect(byName(BROKER.INTAKE).executeAs).toBeUndefined();
  });
});
