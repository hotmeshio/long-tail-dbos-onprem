import { DBOS } from '@dbos-inc/dbos-sdk';
import { conditional } from '@hotmeshio/long-tail-dbos';
import { vi, type Mock } from 'vitest';

import * as manualActivities from '../../src/activities/manual';
import { LINE, SET_OUTCOME } from '../../src/modules/manual-line';
import { PROFILE, stagedItem } from './sales-order-fixtures';

/**
 * What the manual run's tests share. Each test file mocks the DBOS SDK, the
 * waits, the steps and the activities (vi.mock hoists per file); this module
 * reads those mocks back.
 */
export const SO = 'S-1001';
export const WALKER = 'hana';
export const START_ID = 'esc-start-1';
export const frames = [
  { unitId: 'S-1001-A-1', item: stagedItem('S-1001-A', 2), serialNumber: 'PRN-005' },
  { unitId: 'S-1001-A-2', item: stagedItem('S-1001-A', 2), serialNumber: 'PRN-006' },
];
export const input = { escalationId: 'esc-1', salesOrderId: SO, profile: PROFILE, line: LINE.MANUAL, frames };
export const done = { outcome: SET_OUTCOME.DONE, checks: { x: true } };

/** The start, submitted by the walker. */
export const started = { $resolution: { escalationId: START_ID, resolvedBy: WALKER, resolvedAt: null } };
/** A walk that closed. */
export const walked = {};

export const waits = () => conditional as unknown as Mock;
export const startWorkflow = () => DBOS.startWorkflow as unknown as Mock;
export const steps = () => ({
  printBagLabel: vi.mocked(manualActivities.printBagLabel),
  claimFrames: vi.mocked(manualActivities.claimFrames),
  readHarvest: vi.mocked(manualActivities.readHarvest),
  withdrawFrames: vi.mocked(manualActivities.withdrawFrames),
});

/** Each frame's print run answers with the print it made, in the order the runs started. */
export function printsAre(start: Mock, ...results: Array<Record<string, unknown>>) {
  for (const result of results) start.mockResolvedValueOnce({ getResult: async () => result });
}
export const printed = (unitId: string, attempt: number, serialNumber: string) => ({ unitId, attempt, printed: true, serialNumber });

/** The walk as read after it closes, one read per close. */
export const harvestRead = (failed: string[] = [], pending: string[] = []) => ({
  pending, failed, reasons: Object.fromEntries(failed.map((unitId) => [unitId, 'warping'])),
});
