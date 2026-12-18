import type { LTRoleConfig } from '@hotmeshio/long-tail';

import { ROLE } from '../modules/constants';
import { BATCH_HARVEST_START_FORM, PRINT_HARVEST_FORM } from './forms/harvest-forms';
import { BATCH_HARVEST_LIST, MANUAL_REVIEW_LIST, PRINT_HARVEST_LIST, SET_LIST } from './lists';
import { MANUAL_REVIEW_FORM, stationForm } from './manual-forms';
import { ENTITY, step, waiting } from './role-parts';

/** A manual line row is one set, found by its sales order's bag. */
const SET = { entity_facet: 'salesOrderId', entity_state_source: ENTITY.BY_ROLE } as const;
const TO_REVIEWING = { properties: { on_cancel: 'The set goes to manual reviewing, where a person decides its next step.' } };

/**
 * The manual line's queues: the harvest, one walk per set over a row per
 * frame; gluing, trimming and quality inspecting by hand, one row per set;
 * and manual reviewing.
 */
export const manualRoles: LTRoleConfig[] = [
  {
    role: ROLE.BATCH_HARVESTING, title: 'Batch harvesting', form_schema: BATCH_HARVEST_START_FORM, list_schema: BATCH_HARVEST_LIST, ...SET, ...step(ROLE.PRINTING, 10, 12),
    properties: { on_cancel: 'The set goes to manual reviewing. Its frames still open are withdrawn, and their printers go to print servicing.' },
  },
  {
    role: ROLE.PRINT_HARVESTING, title: 'Print harvesting', form_schema: PRINT_HARVEST_FORM, list_schema: PRINT_HARVEST_LIST, enforce_schema: true,
    entity_facet: ENTITY.FACET, entity_state_source: ENTITY.BY_ROLE,
    properties: { on_cancel: 'The frame never reaches the bag: it prints again, and its printer goes to print servicing.' },
  },
  { role: ROLE.GLUING, title: 'Hand gluing', form_schema: stationForm(ROLE.GLUING), list_schema: SET_LIST, enforce_schema: true, ...SET, ...TO_REVIEWING, ...step(ROLE.BATCH_HARVESTING, 20, 12) },
  { role: ROLE.HAND_TRIMMING, title: 'Hand trimming', form_schema: stationForm(ROLE.HAND_TRIMMING), list_schema: SET_LIST, enforce_schema: true, ...SET, ...TO_REVIEWING, ...step(ROLE.GLUING, 20, 12) },
  {
    role: ROLE.QUALITY_INSPECTING, title: 'Hand inspecting', form_schema: stationForm(ROLE.QUALITY_INSPECTING), list_schema: SET_LIST, enforce_schema: true,
    ...SET, ...TO_REVIEWING, ...step(ROLE.HAND_TRIMMING, 20, 12),
  },
  {
    role: ROLE.MANUAL_REVIEWING,
    title: 'Manual reviewing',
    form_schema: MANUAL_REVIEW_FORM,
    list_schema: MANUAL_REVIEW_LIST,
    enforce_schema: true,
    ...SET,
    ...step(ROLE.QUALITY_INSPECTING, 30, 6),
    portals: [
      {
        key: 'manual-line',
        label: 'The manual line',
        counts: [{ label: 'Decisions', url: `/escalations/available?role=${ROLE.MANUAL_REVIEWING}`, blurb: 'Sets that stopped' }],
        rows: [
          [waiting('Waiting for printers', ROLE.PRIORITIZING), waiting('Waiting to print', ROLE.PRINTING)],
          [waiting('Waiting at harvesting', ROLE.BATCH_HARVESTING), waiting('Waiting at gluing', ROLE.GLUING)],
          [waiting('Waiting at trimming', ROLE.HAND_TRIMMING), waiting('Waiting at quality inspecting', ROLE.QUALITY_INSPECTING)],
        ],
      },
    ],
  },
];
