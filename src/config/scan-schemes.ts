import type { LTScanSchemeConfig } from '@hotmeshio/long-tail';

import { ESCALATION_STATUS, ESCALATION_SUBTYPE, ROLE, SCAN_SCHEME } from '../modules/constants';

const PENDING = ESCALATION_STATUS.PENDING;

/** A badge names who is acting; the next scan spends it. */
const badge: LTScanSchemeConfig = {
  version: SCAN_SCHEME.BADGE,
  name: 'Badge',
  kind: 'identity',
  target_facet: 'badge_id',
  encoding: 'delimited',
  grant_ttl_seconds: 120,
  grant_max_uses: 1,
  grant_scope: 'action',
  rules: [{ category: '0', name: 'Badge', steps: [], fallback: { markdown: 'Unknown badge. See a lead.' } }],
};

/** Scanning a unit at final inspection holds it and names the sales order's bag it goes in. */
const unit: LTScanSchemeConfig = {
  version: SCAN_SCHEME.UNIT,
  name: 'Unit',
  target_facet: 'unitId',
  encoding: 'delimited',
  rules: [
    {
      category: '0',
      name: 'Hold the unit',
      steps: [
        {
          query: { roles: [ROLE.PACKAGING], status: PENDING },
          verb: 'hold',
          params: {
            hold: {
              ttlSeconds: 300,
              label: '{scan.target}',
              headline: '{item.salesOrderId}',
              expect: { schemes: [SCAN_SCHEME.BAG], prompt: "Scan this sales order's bag." },
            },
          },
        },
      ],
      fallback: { markdown: 'This unit is not waiting at final inspection.' },
    },
  ],
};

/** Scanning a sales order's bag puts the held unit in it, or shows the bag. */
const bag: LTScanSchemeConfig = {
  version: SCAN_SCHEME.BAG,
  name: 'Bag',
  target_facet: 'salesOrderId',
  encoding: 'delimited',
  rules: [
    {
      category: '0',
      name: 'Bag the unit',
      steps: [
        {
          query: { roles: [ROLE.COLLATING], status: PENDING },
          verb: 'accumulate',
          requireActingIdentity: true,
          subject: { schemes: [SCAN_SCHEME.UNIT] },
          match: { target: ['{subject.salesOrderId}'] },
          refuse: {
            markdown: "That's not this unit's bag. It goes in **{subject.salesOrderId}**.",
            conflict: 'That bag just closed. Scan the unit again.',
            missing: 'No open bag for **{subject.salesOrderId}**. Keep the unit at the bench.',
          },
          done: { markdown: 'Put it in **{container.salesOrderId}**. All good.' },
          params: {
            itemKey: '{subject.unitId}',
            accumulate: { from: 'subject', container: { roles: [ROLE.COLLATING], subtypes: [ESCALATION_SUBTYPE.COLLATING] } },
          },
        },
        {
          query: { roles: [ROLE.COLLATING], status: PENDING },
          verb: 'present',
          facts: [
            { label: 'Sales order', value: '{item.salesOrderId}' },
            { label: 'Units', value: '{item.accumulate_count} of {item.accumulate_max}' },
          ],
          choices: [{ label: 'View details', verb: 'show-detail' }],
        },
      ],
    },
  ],
};

/** Scanning a printer opens what it waits on a person for: a plate, a harvest or service. */
const printer: LTScanSchemeConfig = {
  version: SCAN_SCHEME.PRINTER,
  name: 'Printer',
  target_facet: 'serialNumber',
  encoding: 'delimited',
  rules: [
    {
      category: '1',
      name: 'Tend this printer',
      steps: [
        { query: { roles: [ROLE.HARVESTING, ROLE.PLATING, ROLE.PRINT_SERVICING], status: PENDING }, verb: 'claim-show-detail' },
      ],
      fallback: { markdown: 'This printer needs nothing right now.' },
    },
  ],
};

const ORDER_ROLES = [ROLE.PRINTING, ROLE.EDGING, ROLE.MOUNTING, ROLE.INSPECTING, ROLE.PACKAGING, ROLE.REVIEWER];

/** Scanning a plate shows the unit riding it, and lets a reviewer send that unit to the reviewer. */
const plate: LTScanSchemeConfig = {
  version: SCAN_SCHEME.PLATE,
  name: 'Plate',
  target_facet: 'carrierId',
  encoding: 'delimited',
  rules: [
    {
      category: '0',
      name: 'Find the unit on this plate',
      steps: [
        {
          query: { roles: ORDER_ROLES, status: PENDING },
          verb: 'present',
          facts: [
            { label: 'Unit', value: '{item.unitId}' },
            { label: 'Sales order', value: '{item.salesOrderId}' },
            { label: 'Plate', value: '{item.carrierId}' },
            { label: 'Attempt', value: '{item.attempt}' },
          ],
          choices: [
            { label: 'View details', verb: 'show-detail' },
            {
              label: 'Send to the reviewer',
              verb: 'cancel',
              roles: [ROLE.REVIEWER],
              requireActingIdentity: true,
              refuse: 'A reviewer sends a unit to the reviewer.',
              confirm: { prompt: 'Send this unit to the reviewer? A reviewer decides its next step.' },
            },
          ],
        },
      ],
      fallback: { markdown: 'No unit is riding this plate.' },
    },
  ],
};

export const scanSchemes: LTScanSchemeConfig[] = [badge, unit, bag, printer, plate];
