import { describe, expect, it } from 'vitest';

import { REVIEWING_ROLES, reviewUnits } from '../../../../src/brokers/crew';
import type { BrokerRow } from '../../../../src/brokers/rows';
import { ROLE } from '../../../../src/modules/constants';
import { FRESH, NOW, RIPE, crewContext, trialRow } from '../../../helpers/crew-rig';
import { trialProgram } from '../../../helpers/trial-program';

const pinned = (stations: string[]) => ({ status: 200, data: { lookups: [{ domain: 'line', key: 'route', version: 2, as: 'route', data: { stations } }] } });

const review = (id: string, stoppedAt: string, reason: string, createdAt = RIPE, salesOrderId = 'T-1'): BrokerRow =>
  ({ id, role: ROLE.AUTOMATED_REVIEWING, created_at: createdAt, metadata: { unitId: `${salesOrderId}-A-1`, salesOrderId, stoppedAt, reason } });

describe('reviewUnits', () => {
  it('reads the reviewer and trial queues', () => {
    expect(REVIEWING_ROLES).toEqual([ROLE.AUTOMATED_REVIEWING, ROLE.TRIALS]);
  });

  it("sends each stopped unit of a trial where the trial says", async () => {
    const { ctx, escalations } = crewContext([trialRow(trialProgram()), review('r-1', 'trimming', '201'), review('r-2', 'packaging', 'cosmetic'), review('r-3', 'printing', 'failed')]);
    expect(await reviewUnits({ now: () => NOW })(ctx)).toEqual({ counts: { trials: 1, decided: 3 } });
    expect(escalations.resolve.mock.calls.map(([call]) => [call.id, call.resolverPayload?.next])).toEqual([['r-1', 'covering'], ['r-2', 'trimming'], ['r-3', 'printing']]);
    expect(escalations.resolve.mock.calls[0][0].resolverPayload).toEqual({ next: 'covering', note: 'trial crew: trimming to covering' });
  });

  it('sends a stopped unit back one along the route its order pinned', async () => {
    const { ctx, escalations } = crewContext([trialRow(trialProgram()), review('r-1', 'trimming', '201'), review('r-2', 'covering', '201')]);
    escalations.getLookups.mockImplementation(async ({ id }) => pinned(id === 'r-1' ? ['covering', 'trimming', 'inspecting'] : ['trimming', 'covering', 'inspecting']));
    expect(await reviewUnits({ now: () => NOW })(ctx)).toEqual({ counts: { trials: 1, decided: 2 } });
    expect(escalations.getLookups.mock.calls.map(([call]) => call)).toEqual([{ id: 'r-1' }, { id: 'r-2' }]);
    expect(escalations.resolve.mock.calls.map(([call]) => [call.id, call.resolverPayload?.next])).toEqual([['r-1', 'covering'], ['r-2', 'trimming']]);
  });

  it("waits the crew's time and leaves other sales orders to a person", async () => {
    const { ctx, escalations } = crewContext([trialRow(trialProgram()), review('r-1', 'covering', '201', FRESH), review('r-2', 'covering', '201', RIPE, 'S-1')]);
    expect(await reviewUnits({ now: () => NOW })(ctx)).toEqual({ counts: { trials: 1, decided: 0 } });
    expect(escalations.resolve).not.toHaveBeenCalled();
  });

  it('counts nothing for a decision the site refuses', async () => {
    const { ctx, escalations } = crewContext([trialRow(trialProgram()), review('r-1', 'trimming', '201')]);
    escalations.resolve.mockResolvedValue({ status: 422, error: 'next is required' });
    expect(await reviewUnits({ now: () => NOW })(ctx)).toEqual({ counts: { trials: 1, decided: 0 } });
  });
});
