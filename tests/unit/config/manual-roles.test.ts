import { describe, expect, it } from 'vitest';

import { BATCH_HARVEST_START_FORM, PRINT_HARVEST_FORM } from '../../../src/config/forms/harvest-forms';
import { BATCH_HARVEST_LIST, MANUAL_REVIEW_LIST, PRINT_HARVEST_LIST, SET_LIST } from '../../../src/config/lists';
import { MANUAL_REVIEW_FORM, stationForm } from '../../../src/config/manual-forms';
import { manualRoles } from '../../../src/config/manual-roles';
import { HUMAN_ROLES, roles } from '../../../src/config/roles';
import { ROLE } from '../../../src/modules/constants';

const SET_QUEUES = [ROLE.BATCH_HARVESTING, ROLE.GLUING, ROLE.HAND_TRIMMING, ROLE.QUALITY_INSPECTING, ROLE.MANUAL_REVIEWING];

const roleOf = (name: string) => {
  const role = manualRoles.find((candidate) => candidate.role === name);
  if (!role) throw new Error(`no role ${name}`);
  return role;
};

describe('manualRoles', () => {
  it('declares the harvest, gluing, trimming, quality inspecting and manual reviewing, each worked by a person', () => {
    expect(manualRoles.map((role) => role.role)).toEqual([
      ROLE.BATCH_HARVESTING, ROLE.PRINT_HARVESTING, ROLE.GLUING, ROLE.HAND_TRIMMING, ROLE.QUALITY_INSPECTING, ROLE.MANUAL_REVIEWING,
    ]);
    for (const role of manualRoles) {
      expect(roles).toContain(role);
      expect(HUMAN_ROLES).toContain(role.role);
    }
  });

  it('finds every set row by its bag and enforces each station and review form on the server', () => {
    for (const name of SET_QUEUES) expect(roleOf(name)).toMatchObject({ entity_facet: 'salesOrderId', entity_state_source: 'role' });
    for (const name of SET_QUEUES.slice(1)) expect(roleOf(name).enforce_schema).toBe(true);
  });

  it("starts a set's harvest from its role form, and judges each frame on a row found by its printer", () => {
    expect(roleOf(ROLE.BATCH_HARVESTING)).toMatchObject({ form_schema: BATCH_HARVEST_START_FORM, list_schema: BATCH_HARVEST_LIST });
    expect(roleOf(ROLE.BATCH_HARVESTING).properties?.on_cancel).toContain('print servicing');
    expect(roleOf(ROLE.PRINT_HARVESTING)).toMatchObject({
      form_schema: PRINT_HARVEST_FORM, list_schema: PRINT_HARVEST_LIST, enforce_schema: true, entity_facet: 'serialNumber', entity_state_source: 'role',
    });
    expect(roleOf(ROLE.PRINT_HARVESTING).properties?.on_cancel).toContain('prints again');
  });

  it("gives each station its own form and the set list, and sends a cancelled set to manual reviewing", () => {
    for (const station of [ROLE.GLUING, ROLE.HAND_TRIMMING, ROLE.QUALITY_INSPECTING]) {
      expect(roleOf(station)).toMatchObject({ form_schema: stationForm(station), list_schema: SET_LIST });
      expect(roleOf(station).properties?.on_cancel).toContain('manual reviewing');
    }
    expect(roleOf(ROLE.MANUAL_REVIEWING)).toMatchObject({ form_schema: MANUAL_REVIEW_FORM, list_schema: MANUAL_REVIEW_LIST });
  });

  it('follows printing with the harvest on the Pace Board, then one station after another', () => {
    expect(manualRoles.map((role) => role.parent_role)).toEqual([ROLE.PRINTING, undefined, ROLE.BATCH_HARVESTING, ROLE.GLUING, ROLE.HAND_TRIMMING, ROLE.QUALITY_INSPECTING]);
    expect(roleOf(ROLE.PRINT_HARVESTING)).not.toHaveProperty('ops_visible');
  });

  it("opens a portal on the manual line's queues for the reviewer", () => {
    const [portal] = roleOf(ROLE.MANUAL_REVIEWING).portals ?? [];
    const urls = [...portal.counts!, ...portal.rows!.flat()].map((entry) => entry.url);
    for (const name of [ROLE.MANUAL_REVIEWING, ROLE.PRINTING, ROLE.BATCH_HARVESTING, ROLE.GLUING, ROLE.HAND_TRIMMING, ROLE.QUALITY_INSPECTING]) {
      expect(urls.some((url) => url.includes(`role=${name}`))).toBe(true);
    }
  });
});
