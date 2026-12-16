import type { CloudEscalation } from '../../lib/cloud-client';
import { ADDON_IDS } from '../../knowledge';
import { ASSET } from '../../modules/constants';
import type { Eye, ManufacturingProfile, OrderAsset, SalesOrder, SalesOrderItem } from '../../types/manufacturing';

const SHA256 = /^[0-9a-f]{64}$/;
const ALIASES: string[] = Object.values(ASSET);
const ITEM_TEXT = ['orderId', 'frameStyle', 'lensMaterial', 'coating', 'lotNumber'] as const;
const PROFILE_TEXT = ['printerModel', 'filament', 'nozzle'] as const;
const EYE_FIELDS = ['sphere', 'cylinder', 'axis', 'add'] as const;

function fail(row: CloudEscalation, what: string): never {
  throw new Error(`escalation ${row.id} is not a sales order: ${what}`);
}

function text(row: CloudEscalation, from: Record<string, unknown>, field: string, where: string): string {
  const value = from[field];
  if (typeof value !== 'string' || !value) fail(row, `${where}${field} is missing`);
  return value;
}

function readAsset(row: CloudEscalation, where: string, value: unknown): OrderAsset {
  const asset = (value ?? {}) as Partial<OrderAsset>;
  if (typeof asset.as !== 'string' || !ALIASES.includes(asset.as)) fail(row, `${where}an asset is not one of ${ALIASES.join(', ')}`);
  if (typeof asset.sha256 !== 'string' || !SHA256.test(asset.sha256)) fail(row, `${where}asset "${asset.as}" has no sha256`);
  if (typeof asset.size !== 'number' || asset.size < 0) fail(row, `${where}asset "${asset.as}" has no size`);
  return { as: asset.as, sha256: asset.sha256, size: asset.size };
}

function readEye(row: CloudEscalation, where: string, value: unknown): Eye {
  const eye = (value ?? {}) as Record<string, unknown>;
  for (const field of EYE_FIELDS) {
    if (typeof eye[field] !== 'number') fail(row, `${where}.${field} is not a number`);
  }
  return { sphere: eye.sphere as number, cylinder: eye.cylinder as number, axis: eye.axis as number, add: eye.add as number };
}

function readItem(row: CloudEscalation, value: unknown, index: number): SalesOrderItem {
  if (!value || typeof value !== 'object') fail(row, `item ${index + 1} is not an object`);
  const item = value as Record<string, unknown>;
  const where = `item ${index + 1}: `;
  const fields = Object.fromEntries(ITEM_TEXT.map((field) => [field, text(row, item, field, where)])) as Record<typeof ITEM_TEXT[number], string>;
  const { quantity, prescription, assets } = item;
  const addons = readAddOns(row, where, item.addons);
  if (!Number.isInteger(quantity) || (quantity as number) < 1) fail(row, `${where}quantity is not a whole number above 0`);
  if (!prescription || typeof prescription !== 'object') fail(row, `${where}prescription is missing`);
  const rx = prescription as Record<string, unknown>;
  if (typeof rx.pd !== 'number') fail(row, `${where}prescription.pd is not a number`);
  if (!Array.isArray(assets) || assets.length === 0) fail(row, `${where}it lists no assets`);
  return {
    ...fields,
    quantity: quantity as number,
    prescription: { right: readEye(row, `${where}prescription.right`, rx.right), left: readEye(row, `${where}prescription.left`, rx.left), pd: rx.pd },
    assets: assets.map((asset) => readAsset(row, where, asset)),
    ...(addons.length ? { addons } : {}),
  };
}

/** The add-ons an item names, each a slug the catalog declares. None is the same as no field. */
function readAddOns(row: CloudEscalation, where: string, value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.some((id) => typeof id !== 'string' || !id)) fail(row, `${where}addons is not a list of slugs`);
  const unknown = (value as string[]).filter((id) => !ADDON_IDS.includes(id));
  if (unknown.length) fail(row, `${where}add-on ${unknown.join(', ')} is not in the catalog`);
  return [...new Set(value as string[])];
}

/** The sales order a cloud row advertises, from the data its workflow put on the wait. */
export function readSalesOrder(row: CloudEscalation): SalesOrder {
  let data: Record<string, unknown> | null;
  try {
    data = typeof row.escalation_payload === 'string' ? JSON.parse(row.escalation_payload) : row.escalation_payload;
  } catch (err) {
    throw new Error(`escalation ${row.id} is not a sales order: its data is not JSON`, { cause: err });
  }
  if (!data || typeof data !== 'object') fail(row, 'it carries no data');
  const { items, profile } = data;
  if (!profile || typeof profile !== 'object') fail(row, 'profile is missing');
  if (!Array.isArray(items) || items.length === 0) fail(row, 'it lists no items');
  const read = items.map((item, i) => readItem(row, item, i));
  const ids = read.map((item) => item.orderId);
  if (new Set(ids).size !== ids.length) fail(row, 'an order is listed twice');
  return {
    salesOrderId: text(row, data, 'salesOrderId', ''),
    signalKey: text(row, data, 'signalKey', ''),
    profile: Object.fromEntries(PROFILE_TEXT.map((field) => [field, text(row, profile as Record<string, unknown>, field, 'profile.')])) as unknown as ManufacturingProfile,
    items: read,
  };
}

/** Units the sales order makes: every copy of every item. */
export const unitCount = (order: Pick<SalesOrder, 'items'>) => order.items.reduce((sum, item) => sum + item.quantity, 0);
