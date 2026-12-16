import { describe, expect, it } from 'vitest';

import { readSalesOrder, unitCount } from '../../../../src/brokers/cloud-intake/read-sales-order';
import { ASSET } from '../../../../src/modules/constants';
import { cloudRow, itemData, salesOrderData, sha256Of } from '../../../helpers/order-fixtures';

const SHA = sha256Of('frame');
const RX = itemData().prescription;
const NOT_AN_ALIAS = `an asset is not one of ${ASSET.FRAME}, ${ASSET.PRESCRIPTION}`;
const NOT_SALES_ORDER = 'escalation esc-7 is not a sales order';
const rowWith = (data: unknown) => cloudRow({ id: 'esc-7', escalation_payload: data as string });
const withItem = (change: Record<string, unknown>) => ({ ...salesOrderData(), items: [{ ...itemData(), ...change }] });
const without = (key: string) => {
  const data: Record<string, unknown> = { ...salesOrderData() };
  delete data[key];
  return data;
};
const itemWithout = (key: string) => {
  const item: Record<string, unknown> = { ...itemData() };
  delete item[key];
  return { ...salesOrderData(), items: [item] };
};

describe('readSalesOrder', () => {
  it('reads a sales order from JSON text', () => {
    expect(readSalesOrder(cloudRow())).toEqual(salesOrderData());
  });

  it('reads a sales order already parsed', () => {
    expect(readSalesOrder(rowWith(salesOrderData()))).toEqual(salesOrderData());
  });

  it('keeps the declared fields only', () => {
    const data = { ...withItem({ rush: true, assets: [{ as: ASSET.FRAME, sha256: SHA, size: 5, path: 'x/round-48.gcode.3mf' }] }), carrier: 'ups' };
    expect(readSalesOrder(rowWith(data))).toEqual({ ...salesOrderData(), items: [itemData({ assets: [{ as: ASSET.FRAME, sha256: SHA, size: 5 }] })] });
  });

  it('reads several items, each with its quantity', () => {
    const items = [itemData({ quantity: 2 }), itemData({ orderId: 'A-1043' })];
    const order = readSalesOrder(rowWith(salesOrderData({ items })));
    expect(order.items.map((item) => [item.orderId, item.quantity])).toEqual([['A-1042', 2], ['A-1043', 1]]);
  });

  it('names the row and keeps the cause when the data is not JSON', () => {
    const err = (() => { try { readSalesOrder(rowWith('{not json')); } catch (caught) { return caught as Error; } })();
    expect(err?.message).toBe(`${NOT_SALES_ORDER}: its data is not JSON`);
    expect(err?.cause).toBeInstanceOf(SyntaxError);
  });

  it.each([null, 'null', '"text"', '7'])('throws when the row carries no data: %s', (data) => {
    expect(() => readSalesOrder(rowWith(data))).toThrow(`${NOT_SALES_ORDER}: it carries no data`);
  });

  it.each([
    ['salesOrderId', 'salesOrderId is missing'],
    ['signalKey', 'signalKey is missing'],
    ['profile', 'profile is missing'],
    ['items', 'it lists no items'],
  ])('throws when %s is missing', (key, what) => {
    expect(() => readSalesOrder(rowWith(without(key)))).toThrow(`${NOT_SALES_ORDER}: ${what}`);
  });

  it.each(['printerModel', 'filament', 'nozzle'])('throws when the profile has no %s', (field) => {
    const profile: Record<string, unknown> = { ...salesOrderData().profile };
    delete profile[field];
    expect(() => readSalesOrder(rowWith({ ...salesOrderData(), profile }))).toThrow(`profile.${field} is missing`);
  });

  it.each([
    ['orderId', 'item 1: orderId is missing'],
    ['frameStyle', 'item 1: frameStyle is missing'],
    ['lotNumber', 'item 1: lotNumber is missing'],
    ['quantity', 'item 1: quantity is not a whole number above 0'],
    ['prescription', 'item 1: prescription is missing'],
    ['assets', 'item 1: it lists no assets'],
  ])('throws when an item has no %s', (key, what) => {
    expect(() => readSalesOrder(rowWith(itemWithout(key)))).toThrow(`${NOT_SALES_ORDER}: ${what}`);
  });

  it.each([
    [{ quantity: 0 }, 'quantity is not a whole number above 0'],
    [{ quantity: 1.5 }, 'quantity is not a whole number above 0'],
    [{ quantity: '2' }, 'quantity is not a whole number above 0'],
    [{ orderId: 1042 }, 'orderId is missing'],
    [{ assets: [] }, 'it lists no assets'],
    [{ prescription: { ...RX, pd: '63' } }, 'prescription.pd is not a number'],
    [{ prescription: { ...RX, right: null } }, 'prescription.right.sphere is not a number'],
    [{ prescription: { ...RX, left: { ...RX.left, axis: '85' } } }, 'prescription.left.axis is not a number'],
  ])('throws for the item change %j', (change, what) => {
    expect(() => readSalesOrder(rowWith(withItem(change)))).toThrow(what);
  });

  it.each([
    [{ sha256: SHA, size: 5 }, NOT_AN_ALIAS],
    [null, NOT_AN_ALIAS],
    [{ as: ASSET.FRAME, sha256: 'abc123', size: 5 }, `asset "${ASSET.FRAME}" has no sha256`],
    [{ as: ASSET.FRAME, sha256: SHA }, `asset "${ASSET.FRAME}" has no size`],
    [{ as: ASSET.FRAME, sha256: SHA, size: -1 }, `asset "${ASSET.FRAME}" has no size`],
  ])('throws for the asset %j', (asset, what) => {
    expect(() => readSalesOrder(rowWith(withItem({ assets: [asset] })))).toThrow(`${NOT_SALES_ORDER}: item 1: ${what}`);
  });

  it('throws when an order is listed twice', () => {
    const items = [itemData(), itemData({ quantity: 2 })];
    expect(() => readSalesOrder(rowWith(salesOrderData({ items })))).toThrow(`${NOT_SALES_ORDER}: an order is listed twice`);
  });
});

describe('readSalesOrder add-ons', () => {
  it("reads an item's add-ons once each, and leaves the field off an item with none", () => {
    const order = readSalesOrder(rowWith(withItem({ addons: ['temple-engraving', 'textured-finish', 'temple-engraving'] })));
    expect(order.items[0].addons).toEqual(['temple-engraving', 'textured-finish']);
    expect(readSalesOrder(rowWith(withItem({ addons: [] }))).items[0]).not.toHaveProperty('addons');
    expect(readSalesOrder(cloudRow()).items[0]).not.toHaveProperty('addons');
  });

  it('refuses an add-on the catalog does not declare, naming it', () => {
    expect(() => readSalesOrder(rowWith(withItem({ addons: ['gold-tips'] })))).toThrow(`${NOT_SALES_ORDER}: item 1: add-on gold-tips is not in the catalog`);
  });

  it('refuses add-ons that are not a list of slugs', () => {
    expect(() => readSalesOrder(rowWith(withItem({ addons: 'temple-engraving' })))).toThrow('item 1: addons is not a list of slugs');
    expect(() => readSalesOrder(rowWith(withItem({ addons: [''] })))).toThrow('item 1: addons is not a list of slugs');
  });
});

describe('unitCount', () => {
  it('counts every copy of every item', () => {
    expect(unitCount({ items: [itemData({ quantity: 2 }), itemData({ orderId: 'A-1043' })] })).toBe(3);
  });
});
