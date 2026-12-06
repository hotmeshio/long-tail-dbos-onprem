import { describe, expect, it } from 'vitest';

import { rowsOf } from '../../../src/brokers/rows';

const ROW = { id: 'row-1', metadata: { orderId: 'A-1042' } };

describe('rowsOf', () => {
  it('returns a result that is a list of rows', () => {
    expect(rowsOf({ status: 200, data: [ROW] })).toEqual([ROW]);
  });

  it('returns the rows of a paged result', () => {
    expect(rowsOf({ status: 200, data: { escalations: [ROW], total: 1 } })).toEqual([ROW]);
  });

  it('returns an empty list when the result carries no rows', () => {
    expect(rowsOf({ status: 200 })).toEqual([]);
    expect(rowsOf({ status: 200, data: {} })).toEqual([]);
  });

  it('throws with the error of a failed read', () => {
    expect(() => rowsOf({ status: 403, error: 'forbidden' })).toThrow('read escalations: forbidden');
  });

  it('throws with the status when a failed read names no error', () => {
    expect(() => rowsOf({ status: 500 })).toThrow('read escalations: 500');
  });

  it('reads a status below 400 as a good read', () => {
    expect(rowsOf({ status: 399, data: [ROW] })).toEqual([ROW]);
  });
});
