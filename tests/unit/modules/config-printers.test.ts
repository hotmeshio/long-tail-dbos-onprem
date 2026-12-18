import { describe, expect, it } from 'vitest';

import { printersPerLine } from '../../../src/modules/config';

describe('PRINTERS_PER_LINE', () => {
  it('holds four printers a line unless the site asks for more', () => {
    expect(printersPerLine({})).toBe(4);
    expect(printersPerLine({ PRINTERS_PER_LINE: '50' })).toBe(50);
  });

  it('refuses a count that is not a whole number from 1 to 100', () => {
    expect(() => printersPerLine({ PRINTERS_PER_LINE: '0' })).toThrow('PRINTERS_PER_LINE must be greater than 0');
    expect(() => printersPerLine({ PRINTERS_PER_LINE: '101' })).toThrow('PRINTERS_PER_LINE must be at most 100');
    expect(() => printersPerLine({ PRINTERS_PER_LINE: 'many' })).toThrow('PRINTERS_PER_LINE must be an integer');
  });
});
