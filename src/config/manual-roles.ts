import type { LTRoleConfig } from '@hotmeshio/long-tail';

import { ROLE } from '../modules/constants';
import { MANUAL_REVIEW_LIST, SET_LIST } from './lists';
import { MANUAL_REVIEW_FORM, stationForm } from './manual-forms';
import { ENTITY, step, waiting } from './role-parts';

/** A manual line row is one set, found by its sales order's bag. */
const SET = { entity_facet: 'salesOrderId', entity_state_source: ENTITY.BY_ROLE } as const;
const TO_REVIEWING = { properties: { on_cancel: 'The set goes to manual reviewing, where a person decides its next step.' } };

/** The manual line's queues: gluing, trimming and quality inspecting by hand, one row per set, and manual reviewing. */
export const manualRoles: LTRoleConfig[] = [
  { role: ROLE.GLUING, title: 'Gluing', form_schema: stationForm(ROLE.GLUING), list_schema: SET_LIST, enforce_schema: true, ...SET, ...TO_REVIEWING, ...step(ROLE.HARVESTING, 20, 12) },
  { role: ROLE.TRIMMING, title: 'Trimming', form_schema: stationForm(ROLE.TRIMMING), list_schema: SET_LIST, enforce_schema: true, ...SET, ...TO_REVIEWING, ...step(ROLE.GLUING, 20, 12) },
  {
    role: ROLE.QUALITY_INSPECTING, title: 'Quality inspecting', form_schema: stationForm(ROLE.QUALITY_INSPECTING), list_schema: SET_LIST, enforce_schema: true,
    ...SET, ...TO_REVIEWING, ...step(ROLE.TRIMMING, 20, 12),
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
          [waiting('Waiting at harvesting', ROLE.HARVESTING), waiting('Waiting at gluing', ROLE.GLUING)],
          [waiting('Waiting at trimming', ROLE.TRIMMING), waiting('Waiting at quality inspecting', ROLE.QUALITY_INSPECTING)],
        ],
      },
    ],
  },
];
