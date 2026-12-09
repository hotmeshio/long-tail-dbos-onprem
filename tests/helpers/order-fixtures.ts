import { createHash } from 'node:crypto';

import type { CloudEscalation } from '../../src/lib/cloud-client';
import { ASSET, CLOUD_ROLE, ESCALATION_STATUS } from '../../src/modules/constants';
import type { SalesOrder, SalesOrderInput, SalesOrderItem, StagedItem } from '../../src/types/manufacturing';

export const INTAKE_ROLE = CLOUD_ROLE.MANUFACTURING;
export const SALES_ORDER_ID = 'S-1001';
export const ORDER_ID = 'A-1042';
export const FRAME_NAME = 'round-48.gcode.3mf';
/** The frame's name on the site's disk: items share a directory, so files carry their order id. */
export const STAGED_FRAME_NAME = `${ORDER_ID}-${FRAME_NAME}`;
export const FRAME_BYTES = '; round-48 frame\nG28\nG1 X48 Y20\n';
export const PROFILE = { printerModel: 'P1S', filament: 'PLA', nozzle: '0.4' };

export const sha256Of = (content: string) => createHash('sha256').update(content).digest('hex');

/** One item of a sales order as the cloud describes it. */
export function itemData(overrides: Partial<SalesOrderItem> = {}): SalesOrderItem {
  return {
    orderId: ORDER_ID,
    quantity: 1,
    frameStyle: 'round-48',
    lensMaterial: 'polycarbonate',
    coating: 'anti-glare',
    lotNumber: 'LOT-4417',
    prescription: {
      right: { sphere: -1.25, cylinder: -0.5, axis: 90, add: 0 },
      left: { sphere: -1, cylinder: -0.25, axis: 85, add: 0 },
      pd: 63,
    },
    assets: [{ as: ASSET.FRAME, sha256: sha256Of(FRAME_BYTES), size: Buffer.byteLength(FRAME_BYTES) }],
    ...overrides,
  };
}

/** The data a cloud workflow puts on a manufacturing wait. */
export function salesOrderData(overrides: Partial<SalesOrder> = {}): SalesOrder {
  return {
    salesOrderId: SALES_ORDER_ID,
    profile: { ...PROFILE },
    signalKey: `manufacturing-${SALES_ORDER_ID}`,
    items: [itemData()],
    ...overrides,
  };
}

/** A pending cloud row of the intake role, with its data as JSON text. */
export function cloudRow(overrides: Partial<CloudEscalation> = {}): CloudEscalation {
  return {
    id: 'esc-1',
    role: INTAKE_ROLE,
    type: 'manufacturing',
    status: ESCALATION_STATUS.PENDING,
    assigned_to: null,
    metadata: null,
    envelope: null,
    escalation_payload: JSON.stringify(salesOrderData()),
    ...overrides,
  };
}

/** An item with its frame on the site's disk. */
export function stagedItem(overrides: Partial<StagedItem> = {}): StagedItem {
  const item = itemData();
  return { ...item, assets: item.assets.map((asset) => ({ ...asset, name: STAGED_FRAME_NAME })), ...overrides };
}

/** What intake hands the sales order's workflow. */
export function salesOrderInput(overrides: Partial<SalesOrderInput> = {}): SalesOrderInput {
  const { items: _items, ...order } = salesOrderData();
  return { ...order, escalationId: 'esc-1', items: [stagedItem()], ...overrides };
}
