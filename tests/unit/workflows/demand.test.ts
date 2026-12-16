import { conditional } from '@hotmeshio/long-tail-dbos';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import { ESCALATION_SUBTYPE, ESCALATION_TYPE, ROLE, WAIT_TIMEOUT } from '../../../src/modules/constants';
import { demandDescription, prioritize, type Demand } from '../../../src/workflows/demand';
import { LINE, PROFILE, SALES_ORDER_ID } from '../../helpers/sales-order-fixtures';

vi.mock('@hotmeshio/long-tail-dbos', () => ({ conditional: vi.fn() }));

const waits = conditional as unknown as Mock;
const KEY = 'prioritize-S-1001';

const salesOrder: Demand = { ownerId: SALES_ORDER_ID, salesOrderId: SALES_ORDER_ID, printers: 3, profile: PROFILE, reprint: false };
const unit: Demand = { ownerId: 'A-1042-1', salesOrderId: SALES_ORDER_ID, printers: 1, profile: PROFILE, line: LINE, reprint: true };

beforeEach(() => {
  waits.mockReset();
  waits.mockResolvedValue({ line: LINE, printers: ['PRN-001'] });
});

describe('prioritize', () => {
  it("parks a sales order's request in prioritizing with its profile and printer count", async () => {
    expect(await prioritize(KEY, salesOrder)).toEqual({ line: LINE, printers: ['PRN-001'] });
    expect(waits).toHaveBeenCalledWith(KEY, {
      role: ROLE.PRIORITIZING,
      type: ESCALATION_TYPE.DEMAND,
      subtype: ESCALATION_SUBTYPE.SALES_ORDER,
      description: 'S-1001 needs 3 printers (P1S, PLA)',
      priority: 3,
      metadata: { ownerId: SALES_ORDER_ID, salesOrderId: SALES_ORDER_ID, printers: 3, ...PROFILE, reprint: false },
      signalKey: KEY,
      timeout: WAIT_TIMEOUT.OPERATOR,
    });
  });

  it("parks a unit's request on its line, ahead of first prints when it is a reprint", async () => {
    await prioritize('A-1042-1-4-prioritizing', unit);
    expect(waits.mock.calls[0][1]).toMatchObject({
      subtype: ESCALATION_SUBTYPE.UNIT,
      priority: 2,
      metadata: { ownerId: 'A-1042-1', printers: 1, line: LINE, reprint: true },
    });
  });

  it('leaves the line out of a request that has none', async () => {
    await prioritize(KEY, salesOrder);
    expect(waits.mock.calls[0][1].metadata).not.toHaveProperty('line');
  });

  it('passes a cancelled or expired wait through', async () => {
    waits.mockResolvedValue(null);
    expect(await prioritize(KEY, salesOrder)).toBeNull();
  });
});

describe('demandDescription', () => {
  it('reads as the sales order needing its printers', () => {
    expect(demandDescription(salesOrder)).toBe('S-1001 needs 3 printers (P1S, PLA)');
    expect(demandDescription({ ...salesOrder, printers: 1 })).toBe('S-1001 needs a printer (P1S, PLA)');
  });

  it('names the line a sales order is pinned to, and keeps its subtype a sales order', async () => {
    expect(demandDescription({ ...salesOrder, line: 'line-02' })).toBe('S-1001 needs 3 printers (P1S, PLA) on line-02');
    waits.mockResolvedValue(null);
    await prioritize(KEY, { ...salesOrder, line: 'line-02' });
    expect(waits.mock.calls.at(-1)?.[1]).toMatchObject({ subtype: 'sales-order', metadata: { line: 'line-02' } });
  });

  it('reads as a unit needing a printer on its line', () => {
    expect(demandDescription(unit)).toBe('A-1042-1 needs a printer on line-01 (reprint)');
    expect(demandDescription({ ...unit, reprint: false })).toBe('A-1042-1 needs a printer on line-01');
  });
});
