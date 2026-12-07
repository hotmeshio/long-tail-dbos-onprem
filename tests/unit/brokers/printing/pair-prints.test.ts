import { describe, expect, it } from 'vitest';

import { pairPrints, type IdlePrinter, type PrintNeed } from '../../../../src/brokers/printing/pair-prints';

const need = (id: string, overrides: Partial<PrintNeed> = {}): PrintNeed => ({
  id,
  orderId: `order-${id}`,
  priority: 3,
  attempt: 1,
  createdAt: '2026-01-01T00:00:00Z',
  printerModel: 'P1S',
  filament: 'PLA',
  gcodeUrl: `http://assets.invalid/${id}.3mf`,
  sha256: `sha-${id}`,
  ...overrides,
});

const printer = (serialNumber: string, overrides: Partial<IdlePrinter> = {}): IdlePrinter => ({
  signalKey: `twin-${serialNumber}`,
  fleetAccount: `bot-${serialNumber}`,
  serialNumber,
  printerModel: 'P1S',
  filament: 'PLA',
  idleSince: '2026-01-01T00:00:00Z',
  ...overrides,
});

const pairs = (needs: PrintNeed[], printers: IdlePrinter[]) =>
  pairPrints(needs, printers).map((pair) => [pair.need.id, pair.printer.serialNumber]);

describe('pairPrints', () => {
  it('pairs nothing without a need or without a printer', () => {
    expect(pairPrints([], [printer('PRN-001')])).toEqual([]);
    expect(pairPrints([need('a')], [])).toEqual([]);
  });

  it('pairs a need with a printer of its model and filament', () => {
    const a = need('a');
    const p = printer('PRN-001');
    expect(pairPrints([a], [p])).toEqual([{ need: a, printer: p }]);
  });

  it('skips a need no printer fits and still pairs the next', () => {
    const needs = [need('a', { filament: 'PETG', priority: 1 }), need('b', { printerModel: 'X1C' }), need('c')];
    expect(pairs(needs, [printer('PRN-001')])).toEqual([['c', 'PRN-001']]);
  });

  it('serves the lower priority number first', () => {
    const needs = [need('a', { priority: 3 }), need('b', { priority: 1 }), need('c', { priority: 2 })];
    expect(pairs(needs, [printer('PRN-001'), printer('PRN-002')])).toEqual([['b', 'PRN-001'], ['c', 'PRN-002']]);
  });

  it('serves a reprint ahead of a first print of the same priority', () => {
    const needs = [need('a'), need('b', { attempt: 2 }), need('c', { attempt: 3 })];
    expect(pairs(needs, [printer('PRN-001'), printer('PRN-002')])).toEqual([['c', 'PRN-001'], ['b', 'PRN-002']]);
  });

  it('serves the older need when priority and attempt are equal', () => {
    const needs = [need('a', { createdAt: '2026-01-01T00:00:02Z' }), need('b', { createdAt: '2026-01-01T00:00:01Z' })];
    expect(pairs(needs, [printer('PRN-001')])).toEqual([['b', 'PRN-001']]);
  });

  it('gives the most urgent need the printer idle longest', () => {
    const printers = [printer('PRN-001', { idleSince: '2026-01-01T00:00:09Z' }), printer('PRN-002', { idleSince: '2026-01-01T00:00:01Z' })];
    expect(pairs([need('a', { priority: 1 }), need('b')], printers)).toEqual([['a', 'PRN-002'], ['b', 'PRN-001']]);
  });

  it('uses each printer once', () => {
    expect(pairs([need('a'), need('b')], [printer('PRN-001')])).toEqual([['a', 'PRN-001']]);
  });

  it('leaves its inputs in the order it was given them', () => {
    const needs = [need('a'), need('b', { priority: 1 })];
    const printers = [printer('PRN-001', { idleSince: '2026-01-01T00:00:09Z' }), printer('PRN-002')];
    pairPrints(needs, printers);
    expect(needs.map((n) => n.id)).toEqual(['a', 'b']);
    expect(printers.map((p) => p.serialNumber)).toEqual(['PRN-001', 'PRN-002']);
  });
});
