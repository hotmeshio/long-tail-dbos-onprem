import { conditional } from '@hotmeshio/long-tail-dbos';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import { MANUAL_ROUTE, checksAt, reasonsAt } from '../../../../src/knowledge';
import { ROLE, ROW_TYPE } from '../../../../src/modules/constants';
import { LINE, MANUAL_STEP } from '../../../../src/modules/manual-line';
import { firstSetState, nextSetState } from '../../../../src/workflows/manual/set-states';
import { postReview, postStation } from '../../../../src/workflows/manual/set-waits';
import { PROFILE, stagedItem } from '../../../helpers/sales-order-fixtures';
import { pinnedAt } from '../../../helpers/pinned';
import { waitConfig } from '../../../helpers/wait-script';

vi.mock('@hotmeshio/long-tail-dbos', () => ({ conditional: vi.fn() }));

const waits = conditional as unknown as Mock;
const frames = [{ unitId: 'S-1-A-1', item: stagedItem('S-1-A', 1), serialNumber: 'PRN-005' }];
const input = { escalationId: 'esc-1', salesOrderId: 'S-1', profile: PROFILE, line: LINE.MANUAL, frames };
const PINNED = { ...pinnedAt(4, checksAt(ROLE.TRIMMING)), ...pinnedAt(2, reasonsAt(ROLE.TRIMMING), MANUAL_ROUTE) };

beforeEach(() => waits.mockReset());

describe('set waits', () => {
  it("opens a station's row for the whole set, with the station's checklist and reasons pinned", async () => {
    await postStation('S-1-4-trimming', input, firstSetState(frames), ROLE.TRIMMING, PINNED);
    expect(waitConfig(waits, 'S-1-4-trimming')).toMatchObject({
      role: ROLE.TRIMMING,
      type: ROW_TYPE.NEED,
      description: 'S-1 needs trimming: 1 frame',
      metadata: { salesOrderId: 'S-1', bagKey: 'S-1', line: LINE.MANUAL, unitCount: 1 },
      envelope: { frames: [{ value: 'S-1-A-1', label: 'S-1-A-1' }] },
      lookups: [
        { domain: 'manual-line', key: 'checks-trimming', version: 4, as: 'checks' },
        { domain: 'manual-line', key: 'reasons-trimming', version: 2, as: 'reasons' },
        { domain: 'manual-line', key: 'route', version: 2, as: 'route' },
      ],
      withResolution: true,
    });
  });

  it('asks manual reviewing where a stopped set goes, starting the form from the suggestion', async () => {
    const stopped = nextSetState({ ...firstSetState(frames), step: MANUAL_STEP.HARVESTING, printed: [{ unitId: 'S-1-A-1', attempt: 1, serialNumber: 'PRN-005' }] }, null, MANUAL_ROUTE.data);
    await postReview('S-1-3-manual-reviewing', input, stopped, pinnedAt(5, MANUAL_ROUTE));
    expect(waitConfig(waits, 'S-1-3-manual-reviewing')).toMatchObject({
      role: ROLE.MANUAL_REVIEWING,
      type: ROW_TYPE.REVIEW,
      subtype: MANUAL_STEP.HARVESTING,
      description: 'S-1 needs manual reviewing: the harvesting wait was cancelled',
      metadata: { stoppedAt: MANUAL_STEP.HARVESTING, reason: 'the harvesting wait was cancelled', line: LINE.MANUAL },
      envelope: { formDefaults: { next: MANUAL_STEP.PRINTING, frames: ['S-1-A-1'] } },
      lookups: [{ domain: 'manual-line', key: 'route', version: 5, as: 'route' }],
    });
  });
});
