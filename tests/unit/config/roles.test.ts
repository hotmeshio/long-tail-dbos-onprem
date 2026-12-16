import { Machines } from '@hotmeshio/long-tail';
import { describe, expect, it } from 'vitest';

import {
  COLLATING_FORM, COLLATING_LIST, HUMAN_ROLES, MACHINE_LIST, NEED_FORM, NEED_LIST, PACKAGING_FORM, PACKAGING_LIST, PRIORITIZING_LIST,
  GANTRY_SERVICE_FORM, REVIEW_FORM, SERVICE_FORM, STATION_SERVICE_FORM, STOP_FORM, STOP_LIST, roles,
} from '../../../src/config/roles';
import { OUTCOME, ROLE } from '../../../src/modules/constants';

const MACHINE_ROLES = [ROLE.PRINTER, ROLE.GANTRY, ROLE.STATION];
const NEED_ROLES = [ROLE.PRINTING, ROLE.MOUNTING, ROLE.EDGING, ROLE.INSPECTING];
const roleOf = (name: string) => {
  const found = roles.find((entry) => entry.role === name);
  if (!found) throw new Error(`no role ${name}`);
  return found;
};

describe('roles', () => {
  it('declares every site queue once', () => {
    expect(roles.map((entry) => entry.role).sort()).toEqual(Object.values(ROLE).sort());
  });

  it('gives every role a title', () => {
    for (const entry of roles) expect(entry.title).toBeTruthy();
  });

  it('shows each machine by serial number in the state its twin holds', () => {
    for (const name of MACHINE_ROLES) {
      expect(roleOf(name)).toMatchObject({ entity_facet: 'serialNumber', entity_state_source: 'subtype' });
      expect(roleOf(name).form_schema).toBe(Machines.HANDOFF_FORM_SCHEMA);
      expect(roleOf(name).list_schema).toBe(MACHINE_LIST);
    }
  });

  it('gives each unit step the need form and list, keyed by unit', () => {
    for (const name of NEED_ROLES) {
      expect(roleOf(name)).toMatchObject({ entity_facet: 'unitId', entity_state_source: 'role' });
      expect(roleOf(name).form_schema).toBe(NEED_FORM);
      expect(roleOf(name).list_schema).toBe(NEED_LIST);
    }
    expect(NEED_FORM.required).toEqual(['outcome']);
    expect(NEED_FORM.properties.outcome['x-lt-options'].map((option) => option.value)).toEqual([OUTCOME.DONE, OUTCOME.FAILED]);
  });

  it('charts the floor as one sequence from prioritizing to the bag, then the reviewer', () => {
    const sequence = [ROLE.PRIORITIZING, ROLE.PRINTING, ROLE.HARVESTING, ROLE.MOUNTING, ROLE.EDGING, ROLE.INSPECTING, ROLE.PACKAGING, ROLE.COLLATING, ROLE.AUTOMATED_REVIEWING];
    sequence.forEach((name, i) => {
      const entry = roleOf(name);
      expect(entry.ops_visible).toBe(true);
      expect(entry.parent_role).toBe(i ? sequence[i - 1] : undefined);
      expect(entry.sla_minutes).toBeGreaterThan(0);
      expect(entry.target_per_hour).toBeGreaterThan(0);
      expect(entry.priority_threshold_minutes).toBe(entry.sla_minutes);
    });
    expect(sequence.map((name) => roleOf(name).title)).toEqual(['Prioritizing', 'Printing', 'Harvesting', 'Mounting', 'Edging', 'Inspecting', 'Packaging', 'Collating', 'Reviewing']);
    expect(roleOf(ROLE.PRINTING).ops_home_default).toBe(true);
  });

  it('enforces the review form where a person decides a stopped unit', () => {
    expect(roleOf(ROLE.AUTOMATED_REVIEWING)).toMatchObject({ form_schema: REVIEW_FORM, enforce_schema: true, entity_facet: 'unitId' });
    expect(REVIEW_FORM.required).toEqual(['next']);
    expect(REVIEW_FORM.properties.next['x-lt-options']).toBe('lookup.route.steps');
  });

  it('gives the reviewers a portal that counts every unit queue', () => {
    const [portal] = roleOf(ROLE.AUTOMATED_REVIEWING).portals ?? [];
    expect(portal.key).toBe('floor');
    const urls = JSON.stringify(portal);
    for (const name of [ROLE.AUTOMATED_REVIEWING, ROLE.PRIORITIZING, ...NEED_ROLES, ROLE.PACKAGING]) expect(urls).toContain(`role=${name}`);
    expect(urls.indexOf(`role=${ROLE.MOUNTING}`)).toBeLessThan(urls.indexOf(`role=${ROLE.EDGING}`));
  });

  it('gives the plate stops their form and list, keyed by printer', () => {
    for (const name of [ROLE.PLATING, ROLE.HARVESTING]) {
      expect(roleOf(name)).toMatchObject({ entity_facet: 'serialNumber', entity_state_source: 'role' });
      expect(roleOf(name).form_schema).toBe(STOP_FORM);
      expect(roleOf(name).list_schema).toBe(STOP_LIST);
    }
  });

  it('gives each servicing queue the form that signs its machine back with its settings', () => {
    expect(roleOf(ROLE.PRINT_SERVICING)).toMatchObject({ form_schema: SERVICE_FORM, entity_facet: 'serialNumber' });
    expect(roleOf(ROLE.GANTRY_SERVICING)).toMatchObject({ form_schema: GANTRY_SERVICE_FORM, entity_facet: 'serialNumber' });
    expect(roleOf(ROLE.STATION_SERVICING)).toMatchObject({ form_schema: STATION_SERVICE_FORM });
    expect(Object.keys(SERVICE_FORM.properties)).toEqual(expect.arrayContaining(['line', 'cell', 'position', 'filament', 'nozzle']));
    expect(Object.keys(GANTRY_SERVICE_FORM.properties)).toEqual(expect.arrayContaining(['line', 'cell', 'plateType']));
    expect(GANTRY_SERVICE_FORM.properties).not.toHaveProperty('carrierId');
    expect(Object.keys(STATION_SERVICE_FORM.properties)).toEqual(expect.arrayContaining(['line', 'cell']));
  });

  it('lists every field of its own forms in the order it shows', () => {
    for (const form of [NEED_FORM, REVIEW_FORM, STOP_FORM, SERVICE_FORM, GANTRY_SERVICE_FORM, STATION_SERVICE_FORM, PACKAGING_FORM, COLLATING_FORM]) {
      expect(form['x-lt-order']).toEqual(Object.keys(form.properties));
    }
  });

  it('lists prioritizing demand by who asks, keyed by owner', () => {
    expect(roleOf(ROLE.PRIORITIZING)).toMatchObject({ list_schema: PRIORITIZING_LIST, entity_facet: 'ownerId' });
    expect(roleOf(ROLE.PRIORITIZING).form_schema).toBeUndefined();
  });

  it('enforces the packaging form, which only rejects a unit', () => {
    expect(roleOf(ROLE.PACKAGING)).toMatchObject({ form_schema: PACKAGING_FORM, list_schema: PACKAGING_LIST, enforce_schema: true, entity_facet: 'unitId' });
    expect(PACKAGING_FORM.required).toEqual(['outcome', 'reason', 'returnTo']);
    expect(PACKAGING_FORM.properties.reason['x-lt-options']).toBe('lookup.reasons.items');
    expect(PACKAGING_FORM.properties.outcome['x-lt-options'].map((option) => option.value)).toEqual([OUTCOME.REJECTED]);
    expect(PACKAGING_FORM['x-lt-help']).toContain('scan the unit, then the bag');
  });

  it('shows where a rejected unit goes back to once it is rejected', () => {
    const { returnTo } = PACKAGING_FORM.properties;
    expect(returnTo['x-lt-showIf']).toBe(`resolver.outcome=${OUTCOME.REJECTED}`);
    expect(returnTo['x-lt-options']).toBe('lookup.route.returns');
  });

  it('gives the bag its form and list, keyed by sales order', () => {
    expect(roleOf(ROLE.COLLATING)).toMatchObject({ form_schema: COLLATING_FORM, list_schema: COLLATING_LIST, entity_facet: 'salesOrderId' });
  });

  it('holds a badge at the bag for ten minutes of scans', () => {
    expect(roleOf(ROLE.COLLATING).properties).toEqual({ badge_grant: { ttl_seconds: 600, max_uses: 0 } });
  });

  it("lists the bag roster from the sales order's units at final inspection", () => {
    const roster = COLLATING_FORM.properties.units['x-lt-roster'];
    expect(roster.expected.query).toEqual({ roles: [ROLE.PACKAGING], facets: { salesOrderId: '{{metadata.salesOrderId}}' } });
    expect(roster.key).toBe('{{metadata.unitId}}');
    expect(COLLATING_FORM['x-lt-submit-guard']).toMatchObject({ roster: 'units' });
  });
});

describe('HUMAN_ROLES', () => {
  it('lists declared roles, once each, and no machine or brokered queue', () => {
    expect(new Set(HUMAN_ROLES).size).toBe(HUMAN_ROLES.length);
    for (const name of HUMAN_ROLES) expect(roleOf(name).role).toBe(name);
    for (const name of [...MACHINE_ROLES, ...NEED_ROLES, ROLE.PRIORITIZING]) expect(HUMAN_ROLES).not.toContain(name);
  });
});
