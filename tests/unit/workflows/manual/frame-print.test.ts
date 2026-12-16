import { conditional } from '@hotmeshio/long-tail-dbos';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import * as planActivities from '../../../../src/activities/order/plan';
import { OUTCOME, ROLE, ROW_TYPE } from '../../../../src/modules/constants';
import { LINE } from '../../../../src/modules/manual-line';
import { framePrint } from '../../../../src/workflows/manual/frame-print';
import { PROFILE, SALES_ORDER_ID, stagedItem } from '../../../helpers/sales-order-fixtures';
import { scriptWaits, waitConfig, waitKeys } from '../../../helpers/wait-script';

vi.mock('@dbos-inc/dbos-sdk', () => ({ DBOS: { registerWorkflow: vi.fn((fn: unknown) => fn) } }));
vi.mock('@hotmeshio/long-tail-dbos', () => ({ conditional: vi.fn() }));
vi.mock('../../../../src/lib/durable', () => ({ proxySteps: vi.fn((activities: unknown) => activities) }));
vi.mock('../../../../src/activities/order/plan', () => ({ planOrder: vi.fn() }));

const waits = conditional as unknown as Mock;
const PRINT = { printerModel: 'P1S', filament: 'PLA', nozzle: '0.4', gcodeUrl: 'http://app/frame.3mf', sha256: 'f'.repeat(64) };
const input = {
  unitId: 'S-1001-A-1', escalationId: 'esc-1', salesOrderId: SALES_ORDER_ID, item: stagedItem('S-1001-A', 2), profile: PROFILE,
  line: LINE.MANUAL, attempt: 1, serialNumber: 'PRN-005',
};
const done = { outcome: OUTCOME.DONE, serialNumber: 'PRN-005' };

beforeEach(() => {
  waits.mockReset();
  vi.mocked(planActivities.planOrder).mockResolvedValue({ site: 'site-1', print: PRINT, stations: {} } as never);
});

describe('framePrint', () => {
  it('posts the same printing need an automated unit posts, on the reserved printer of its line', async () => {
    scriptWaits(waits, { 'S-1001-A-1-1-1-printing': done });
    expect(await framePrint(input)).toEqual({ unitId: 'S-1001-A-1', attempt: 1, printed: true, serialNumber: 'PRN-005' });
    expect(waitConfig(waits, 'S-1001-A-1-1-1-printing')).toMatchObject({
      role: ROLE.PRINTING,
      type: ROW_TYPE.NEED,
      subtype: ROLE.PRINTING,
      description: 'S-1001-A-1 needs printing',
      metadata: { unitId: 'S-1001-A-1', orderId: 'S-1001-A', salesOrderId: SALES_ORDER_ID, attempt: 1, ...PRINT, serialNumber: 'PRN-005', line: LINE.MANUAL },
      signalKey: 'S-1001-A-1-1-1-printing',
      withResolution: true,
    });
  });

  it('asks for a printer on its own line when none is reserved, as a reprint', async () => {
    scriptWaits(waits, { 'S-1001-A-1-2-1-prioritizing': { line: LINE.MANUAL, printers: ['PRN-008'] }, 'S-1001-A-1-2-1-printing': done });
    const result = await framePrint({ ...input, attempt: 2, serialNumber: undefined });
    expect(result).toMatchObject({ printed: true, attempt: 2, serialNumber: 'PRN-008' });
    expect(waitConfig(waits, 'S-1001-A-1-2-1-prioritizing').metadata).toMatchObject({ ownerId: 'S-1001-A-1', printers: 1, line: LINE.MANUAL, reprint: true });
  });

  it('asks again as the same attempt when the reservation lapsed before the print started', async () => {
    scriptWaits(waits, {
      'S-1001-A-1-1-1-printing': { outcome: OUTCOME.UNRESERVED },
      'S-1001-A-1-1-2-prioritizing': { line: LINE.MANUAL, printers: ['PRN-006'] },
      'S-1001-A-1-1-2-printing': done,
    });
    expect(await framePrint(input)).toMatchObject({ printed: true, attempt: 1, serialNumber: 'PRN-006' });
  });

  it('prints a failed frame again elsewhere, as its next attempt', async () => {
    scriptWaits(waits, {
      'S-1001-A-1-1-1-printing': { outcome: OUTCOME.FAILED, code: 'print-failed' },
      'S-1001-A-1-2-2-prioritizing': { line: LINE.MANUAL, printers: ['PRN-007'] },
      'S-1001-A-1-2-2-printing': done,
    });
    expect(await framePrint(input)).toMatchObject({ printed: true, attempt: 2, serialNumber: 'PRN-007' });
  });

  it('gives up after three prints, with why the last one failed', async () => {
    const failed = { outcome: OUTCOME.FAILED, code: 'print-failed' };
    scriptWaits(waits, {
      'S-1001-A-1-1-1-printing': failed,
      'S-1001-A-1-2-2-prioritizing': { printers: ['PRN-007'] },
      'S-1001-A-1-2-2-printing': failed,
      'S-1001-A-1-3-3-prioritizing': { printers: ['PRN-008'] },
      'S-1001-A-1-3-3-printing': { outcome: OUTCOME.LOST, code: 'print-lost' },
    });
    expect(await framePrint(input)).toEqual({ unitId: 'S-1001-A-1', attempt: 3, printed: false, serialNumber: 'PRN-008', code: 'print-lost' });
  });

  it('gives up at once when its printing wait is cancelled, or no printer is reserved', async () => {
    scriptWaits(waits, { 'S-1001-A-1-1-1-printing': null });
    expect(await framePrint(input)).toMatchObject({ printed: false, code: 'the printing wait was cancelled' });
    scriptWaits(waits, { 'S-1001-A-1-2-1-prioritizing': null });
    expect(await framePrint({ ...input, attempt: 2, serialNumber: undefined })).toMatchObject({ printed: false, code: 'no printer was reserved' });
    expect(waitKeys(waits).at(-1)).toBe('S-1001-A-1-2-1-prioritizing');
  });
});
