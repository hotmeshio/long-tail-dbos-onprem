import { describe, expect, it } from 'vitest';

import { fleetGovernors, siteBrokers } from '../../../src/brokers';
import { matchPrinting } from '../../../src/brokers/printing';
import { BROKER, FLEET, ROLE } from '../../../src/modules/constants';

const SITE = { siteId: 'site-1', nodeId: 'node-1', lines: ['line-01'] };
const governors = fleetGovernors(SITE);
const governor = (fleetId: string, name: string) => governors[fleetId as keyof typeof governors]!.find((broker) => broker.name === name)!;

describe('fleetGovernors', () => {
  it('governs the printers with prioritizing and printing, and the gantry with its sequencer', () => {
    expect(governors[FLEET.PRINTER]!.map((broker) => broker.name)).toEqual([BROKER.PRIORITIZING, BROKER.PRINTING]);
    expect(governors[FLEET.GANTRY]!.map((broker) => broker.name)).toEqual([BROKER.GANTRY]);
    expect(Object.keys(governors)).toEqual([FLEET.PRINTER, FLEET.GANTRY]);
  });

  it('leaves each governor on its fleet\'s account, the default a fleet gives it', () => {
    for (const list of Object.values(governors)) for (const broker of list!) expect(broker.executeAs).toBeUndefined();
  });

  it('wakes each governor on the queues it reads', () => {
    expect(governor(FLEET.PRINTER, BROKER.PRIORITIZING).roles).toEqual([ROLE.PRIORITIZING, ROLE.PRINTER]);
    expect(governor(FLEET.PRINTER, BROKER.PRINTING).roles).toEqual([ROLE.PRINTING, ROLE.PRINTER]);
    expect(governor(FLEET.PRINTER, BROKER.PRINTING).run).toBe(matchPrinting);
    expect(governor(FLEET.GANTRY, BROKER.GANTRY).roles).toEqual([ROLE.HARVESTING, ROLE.PLATING, ROLE.GANTRY]);
  });
});

describe('siteBrokers', () => {
  it('runs the intake broker on its own bot, on an interval', () => {
    const [intake, ...rest] = siteBrokers(SITE);
    expect(intake).toMatchObject({ name: BROKER.INTAKE, every: '15s' });
    expect(intake.executeAs).toBeUndefined();
    expect(rest).toEqual([]);
  });

  it('runs the conveyor and the crew only for a site playing the mock floor, each on its queues and a timer', () => {
    const brokers = siteBrokers({ ...SITE, conveyor: { mqtt: { url: 'mqtt://localhost:1883', protocolVersion: 4 }, minAgeSeconds: 30 } });
    const named = (name: string) => brokers.find((broker) => broker.name === name)!;
    expect(brokers.map((broker) => broker.name)).toEqual([BROKER.INTAKE, BROKER.CONVEYOR, BROKER.PACKING, BROKER.REVIEWING, BROKER.SERVICING, BROKER.MANUAL]);
    expect(named(BROKER.CONVEYOR)).toMatchObject({ roles: [ROLE.MOUNTING, ROLE.EDGING, ROLE.INSPECTING, ROLE.TRIALS], every: '5s' });
    expect(named(BROKER.CONVEYOR).executeAs).toBeUndefined();
    expect(named(BROKER.PACKING)).toMatchObject({ roles: [ROLE.PACKAGING, ROLE.COLLATING, ROLE.TRIALS], every: '5s' });
    expect(named(BROKER.REVIEWING)).toMatchObject({ roles: [ROLE.AUTOMATED_REVIEWING, ROLE.TRIALS], every: '5s' });
    expect(named(BROKER.SERVICING)).toMatchObject({ roles: [ROLE.PRINT_SERVICING, ROLE.GANTRY_SERVICING, ROLE.STATION_SERVICING, ROLE.TRIALS], every: '5s' });
    expect(named(BROKER.MANUAL)).toMatchObject({
      roles: [ROLE.BATCH_HARVESTING, ROLE.GLUING, ROLE.TRIMMING, ROLE.QUALITY_INSPECTING, ROLE.MANUAL_REVIEWING, ROLE.PRINT_HARVESTING, ROLE.TRIALS], every: '5s',
    });
  });
});
