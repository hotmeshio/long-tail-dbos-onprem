import { describe, expect, it } from 'vitest';

import { PRINTER_SIDE, cubbyOf, positionOf, printerLocation, printerUuid } from '../../../src/floor/printer-identity';

const { LEFT, RIGHT } = PRINTER_SIDE;

describe('cubbyOf', () => {
  it('fills a rack column by column: left then right on each row, three rows a column', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map(cubbyOf)).toEqual([
      { row: 0, column: 0, side: LEFT }, { row: 0, column: 0, side: RIGHT },
      { row: 1, column: 0, side: LEFT }, { row: 1, column: 0, side: RIGHT },
      { row: 2, column: 0, side: LEFT }, { row: 2, column: 0, side: RIGHT },
      { row: 0, column: 1, side: LEFT },
    ]);
  });

  it('puts the hundredth printer at row 1, column 16, on the right', () => {
    expect(cubbyOf(100)).toEqual({ row: 1, column: 16, side: RIGHT });
  });

  it('gives each rack place back its position', () => {
    for (const position of [1, 2, 7, 52, 100]) expect(positionOf(cubbyOf(position))).toBe(position);
  });
});

describe('printer identity', () => {
  it('names where a printer is installed by its line and position, and gives one serial one UUID', () => {
    expect(printerLocation('line-01', 3)).toBe('line-01-P03');
    expect(printerLocation(null, 12)).toBe('line-01-P12');
    expect(printerUuid('PRN-001')).toBe(printerUuid('PRN-001'));
    expect(printerUuid('PRN-001')).not.toBe(printerUuid('PRN-002'));
  });
});
