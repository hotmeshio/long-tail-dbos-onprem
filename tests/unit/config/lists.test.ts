import { describe, expect, it } from 'vitest';

import { MANUAL_REVIEW_LIST, SERVICE_LIST, SET_LIST, STOP_LIST } from '../../../src/config/lists';
import { roles } from '../../../src/config/roles';
import { ROLE } from '../../../src/modules/constants';

const columns = (list: { 'x-lt-columns': Array<{ label: string; value: string }> }) => list['x-lt-columns'].map((column) => [column.label, column.value]);
const LINE_COLUMN = ['Line', '{{metadata.line}}'];

describe('the lists both lines share', () => {
  it('shows the line on every queue both lines use, so a reviewer knows which line a row is on', () => {
    for (const list of [STOP_LIST, SERVICE_LIST, SET_LIST, MANUAL_REVIEW_LIST]) expect(columns(list)).toContainEqual(LINE_COLUMN);
  });

  it('gives harvesting, plating and print servicing those lists', () => {
    const listOf = (name: string) => roles.find((role) => role.role === name)?.list_schema;
    expect(listOf(ROLE.HARVESTING)).toBe(STOP_LIST);
    expect(listOf(ROLE.PLATING)).toBe(STOP_LIST);
    expect(listOf(ROLE.PRINT_SERVICING)).toBe(SERVICE_LIST);
  });

  it("shows a manual set's harvest by its bag", () => {
    expect(columns(STOP_LIST)).toContainEqual(['Bag', '{{metadata.salesOrderId}}']);
    expect(columns(SET_LIST)[0]).toEqual(['Bag', '{{metadata.salesOrderId}}']);
  });
});
