import type { ManufacturingProfile, OrderPipelineInput, SalesOrderInput, StagedItem } from '../../src/types/manufacturing';

export const SALES_ORDER_ID = 'S-1001';
export const LINE = 'line-01';
export const PROFILE: ManufacturingProfile = { printerModel: 'P1S', filament: 'PLA', nozzle: '0.4' };
const SHA = 'a'.repeat(64);

/** One staged item of a sales order, with its frame and prescription on disk. */
export function stagedItem(orderId: string, quantity: number, overrides: Partial<StagedItem> = {}): StagedItem {
  return {
    orderId,
    quantity,
    frameStyle: 'round-48',
    lensMaterial: 'polycarbonate',
    coating: 'anti-glare',
    lotNumber: 'LOT-4417',
    prescription: { right: { sphere: -1.25, cylinder: -0.5, axis: 90, add: 0 }, left: { sphere: -1, cylinder: -0.25, axis: 85, add: 0 }, pd: 63 },
    assets: [
      { as: 'frame', name: `${orderId}-round-48.gcode.3mf`, sha256: SHA, size: 40 },
      { as: 'prescription', name: `${orderId}-prescription.json`, sha256: SHA, size: 90 },
    ],
    ...overrides,
  };
}

/** A sales order of two items: A-1042 twice and A-1043 once, three units in all. */
export function salesOrderInput(overrides: Partial<SalesOrderInput> = {}): SalesOrderInput {
  return {
    salesOrderId: SALES_ORDER_ID,
    profile: PROFILE,
    signalKey: `manufacturing-${SALES_ORDER_ID}`,
    escalationId: 'esc-1001',
    items: [stagedItem('A-1042', 2), stagedItem('A-1043', 1)],
    ...overrides,
  };
}

/** One unit's run input: the first copy of A-1042, reserved on PRN-001. */
export function orderPipelineInput(overrides: Partial<OrderPipelineInput> = {}): OrderPipelineInput {
  return {
    unitId: 'A-1042-1',
    escalationId: 'esc-1001',
    salesOrderId: SALES_ORDER_ID,
    item: stagedItem('A-1042', 2),
    profile: PROFILE,
    lineId: LINE,
    serialNumber: 'PRN-001',
    ...overrides,
  };
}
