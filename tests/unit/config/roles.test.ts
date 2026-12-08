import { Machines } from '@hotmeshio/long-tail';
import { describe, expect, it } from 'vitest';

import {
  BIN_FORM, BIN_LIST, HUMAN_ROLES, MACHINE_LIST, NEED_FORM, NEED_LIST, REVIEW_FORM, SERVICE_FORM, STOP_FORM, STOP_LIST, roles,
} from '../../../src/config/roles';
import { ORDER_STEP, OUTCOME, ROLE, SHIP_VIA } from '../../../src/modules/constants';

const MACHINE_ROLES = [ROLE.PRINTER, ROLE.GANTRY, ROLE.STATION];
const NEED_ROLES = [ROLE.PRINTING, ROLE.EDGING, ROLE.MOUNTING, ROLE.INSPECTING];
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

  it('gives each order step the need form and list, keyed by order', () => {
    for (const name of NEED_ROLES) {
      expect(roleOf(name)).toMatchObject({ entity_facet: 'orderId', entity_state_source: 'role' });
      expect(roleOf(name).form_schema).toBe(NEED_FORM);
      expect(roleOf(name).list_schema).toBe(NEED_LIST);
    }
    expect(NEED_FORM.required).toEqual(['outcome']);
    expect(NEED_FORM.properties.outcome['x-lt-options'].map((option) => option.value)).toEqual([OUTCOME.DONE, OUTCOME.FAILED]);
  });

  it('charts the floor as one sequence from printing to the packages', () => {
    const sequence = [ROLE.PRINTING, ROLE.HARVESTING, ROLE.EDGING, ROLE.MOUNTING, ROLE.INSPECTING, ROLE.PACKAGING];
    sequence.forEach((name, i) => {
      const entry = roleOf(name);
      expect(entry.ops_visible).toBe(true);
      expect(entry.parent_role).toBe(i ? sequence[i - 1] : undefined);
      expect(entry.sla_minutes).toBeGreaterThan(0);
      expect(entry.target_per_hour).toBeGreaterThan(0);
      expect(entry.priority_threshold_minutes).toBe(entry.sla_minutes);
    });
    expect(sequence.map((name) => roleOf(name).title)).toEqual(['Printing', 'Harvesting', 'Edging', 'Mounting', 'Inspecting', 'Packaging']);
    expect(roleOf(ROLE.PRINTING).ops_home_default).toBe(true);
  });

  it('enforces the review form where a person decides a stopped order', () => {
    expect(roleOf(ROLE.REVIEWER)).toMatchObject({ form_schema: REVIEW_FORM, enforce_schema: true, entity_facet: 'orderId' });
    expect(REVIEW_FORM.required).toEqual(['next']);
    expect(REVIEW_FORM.properties.next['x-lt-options'].map((option) => option.value)).toEqual([
      ORDER_STEP.PRINTING, ORDER_STEP.EDGING, ORDER_STEP.MOUNTING, ORDER_STEP.INSPECTING, ORDER_STEP.PACK, ORDER_STEP.SCRAP,
    ]);
  });

  it('gives the reviewers a portal that counts every order queue', () => {
    const [portal] = roleOf(ROLE.REVIEWER).portals ?? [];
    expect(portal.key).toBe('floor');
    const urls = JSON.stringify(portal);
    for (const name of [ROLE.REVIEWER, ...NEED_ROLES]) expect(urls).toContain(`role=${name}`);
  });

  it('gives the plate stops their form and list, keyed by printer', () => {
    for (const name of [ROLE.PLATING, ROLE.HARVESTING]) {
      expect(roleOf(name)).toMatchObject({ entity_facet: 'serialNumber', entity_state_source: 'role' });
      expect(roleOf(name).form_schema).toBe(STOP_FORM);
      expect(roleOf(name).list_schema).toBe(STOP_LIST);
    }
  });

  it('gives the servicing queues the form that signs a machine back', () => {
    for (const name of [ROLE.PRINT_SERVICING, ROLE.GANTRY_SERVICING]) {
      expect(roleOf(name)).toMatchObject({ form_schema: SERVICE_FORM, entity_facet: 'serialNumber' });
    }
  });

  it('lists every field of its own forms in the order it shows', () => {
    for (const form of [NEED_FORM, REVIEW_FORM, STOP_FORM, SERVICE_FORM, BIN_FORM]) {
      expect(form['x-lt-order']).toEqual(Object.keys(form.properties));
    }
  });

  it('gives the bin its form and list, with both ways to ship', () => {
    const bin = roleOf(ROLE.BIN);
    expect(bin.form_schema).toBe(BIN_FORM);
    expect(bin.list_schema).toBe(BIN_LIST);
    expect(BIN_FORM.required).toEqual(['shipVia']);
    expect(BIN_FORM.properties.shipVia['x-lt-options'].map((option) => option.value)).toEqual([SHIP_VIA.PICKUP, SHIP_VIA.COURIER]);
  });

  it('holds a badge at the bin for ten minutes of scans', () => {
    expect(roleOf(ROLE.BIN).properties).toEqual({ badge_grant: { ttl_seconds: 600, max_uses: 0 } });
  });

  it('lists the bin roster from the packages of its own fill', () => {
    expect(BIN_FORM.properties.packages['x-lt-roster'].expected.query).toEqual({
      roles: [ROLE.PACKAGING],
      facets: { binKey: '{{metadata.binKey}}', binFill: '{{metadata.binFill}}' },
    });
  });

  it('lets a shift lead mark a package missing', () => {
    const [missing] = BIN_FORM.properties.packages['x-lt-actions'];
    expect(missing.roles).toEqual([ROLE.SHIFT_LEAD]);
    expect(missing.resolverPayload).toEqual({ outcome: 'missing' });
  });
});

describe('HUMAN_ROLES', () => {
  it('lists declared roles, once each, and no machine or order step queue', () => {
    expect(new Set(HUMAN_ROLES).size).toBe(HUMAN_ROLES.length);
    for (const name of HUMAN_ROLES) expect(roleOf(name).role).toBe(name);
    for (const name of [...MACHINE_ROLES, ...NEED_ROLES, ROLE.PACKAGING]) expect(HUMAN_ROLES).not.toContain(name);
  });
});
