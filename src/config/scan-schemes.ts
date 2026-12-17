import type { LTScanSchemeConfig } from '@hotmeshio/long-tail';

import { ESCALATION_STATUS, ESCALATION_SUBTYPE, ROLE, SCAN_SCHEME } from '../modules/constants';
import { BAG_LABEL } from '../modules/manual-line';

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

/** The manual line's queues a set waits in: scanning its bag claims the set's row and opens it. */
export const SET_ROLES = [ROLE.BATCH_HARVESTING, ROLE.GLUING, ROLE.TRIMMING, ROLE.QUALITY_INSPECTING, ROLE.MANUAL_REVIEWING];

/**
 * A sales order's bag. On the automated line it puts the held unit in the bag.
 * On the manual line, scanning it claims the set's row wherever the set waits.
 * Otherwise it shows the bag. The bag label prints from this scheme.
 */
const bag: LTScanSchemeConfig = {
  version: SCAN_SCHEME.BAG,
  name: 'Bag',
  target_facet: 'salesOrderId',
  encoding: 'delimited',
  labels: [
    {
      name: BAG_LABEL.TEMPLATE,
      title: 'Bag',
      codes: [{ category: '0', tone: 'solid', caption: 'Scan to work this bag' }],
      text: { title: '{target}', lines: ['{item.unitCount} frames', '{item.line}'] },
      symbology: 'code128',
      human_readable: true,
      media: 'thermal-4x2',
    },
  ],
  rules: [
    {
      category: '0',
      name: 'Work the bag',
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
        // With no unit held, the step above passes over, and a manual set's bag claims its row.
        { query: { roles: SET_ROLES, status: PENDING }, verb: 'claim-show-detail', requireActingIdentity: true },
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

/** Scanning a printer opens what it waits on a person for: a plate, a harvest, the frame it holds, or service. */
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
        { query: { roles: [ROLE.HARVESTING, ROLE.PRINT_HARVESTING, ROLE.PLATING, ROLE.PRINT_SERVICING], status: PENDING }, verb: 'claim-show-detail' },
      ],
      fallback: { markdown: 'This printer needs nothing right now.' },
    },
  ],
};

const ORDER_ROLES = [ROLE.PRINTING, ROLE.MOUNTING, ROLE.EDGING, ROLE.INSPECTING, ROLE.PACKAGING, ROLE.AUTOMATED_REVIEWING];

/** Scanning a plate shows the unit riding it, and lets a reviewer send that unit to automated reviewing. */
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
              label: 'Send to automated reviewing',
              verb: 'cancel',
              roles: [ROLE.AUTOMATED_REVIEWING],
              requireActingIdentity: true,
              refuse: 'A reviewer sends a unit to automated reviewing.',
              confirm: { prompt: 'Send this unit to automated reviewing? A reviewer decides its next step.' },
            },
          ],
        },
      ],
      fallback: { markdown: 'No unit is riding this plate.' },
    },
  ],
};

export const scanSchemes: LTScanSchemeConfig[] = [badge, unit, bag, printer, plate];
