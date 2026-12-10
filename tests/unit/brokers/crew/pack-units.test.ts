import { describe, expect, it } from 'vitest';

import { PACKING_ROLES, packUnits } from '../../../../src/brokers/crew';
import type { BrokerRow } from '../../../../src/brokers/rows';
import { ESCALATION_SUBTYPE, OUTCOME, ROLE } from '../../../../src/modules/constants';
import { AREA, CREW } from '../../../../src/trials';
import { FRESH, NOW, RIPE, crewContext, trialRow } from '../../../helpers/crew-rig';
import { striking, trialProgram } from '../../../helpers/trial-program';

const packaging = (id: string, unitId: string, createdAt = RIPE, salesOrderId = 'T-1'): BrokerRow =>
  ({ id, role: ROLE.PACKAGING, created_at: createdAt, metadata: { unitId, salesOrderId, attempt: 1 } });

describe('packUnits', () => {
  it('reads the packaging, bag and trial queues', () => {
    expect(PACKING_ROLES).toEqual([ROLE.PACKAGING, ROLE.COLLATING, ROLE.TRIALS]);
  });

  it("scans a trial's unit into its bag, as the unit scan and the bag scan do", async () => {
    const { ctx, escalations } = crewContext([trialRow(trialProgram()), packaging('p-1', 'T-1-A-1')]);
    expect(await packUnits({ now: () => NOW })(ctx)).toEqual({ counts: { trials: 1, packed: 1, rejected: 0 } });
    expect(escalations.accumulateByMetadata).toHaveBeenCalledWith({
      key: 'salesOrderId', value: 'T-1', restrictRoles: [ROLE.COLLATING], container: { subtypes: [ESCALATION_SUBTYPE.COLLATING] },
      itemKey: 'T-1-A-1', reciprocal: { id: 'p-1' },
    });
  });

  it('rejects a unit with the reason its trial programs and the step that reason suggests', async () => {
    const { ctx, escalations } = crewContext([trialRow(striking(AREA.PACKAGING, 'fit')), packaging('p-1', 'T-1-A-1')]);
    expect(await packUnits({ now: () => NOW })(ctx)).toEqual({ counts: { trials: 1, packed: 0, rejected: 1 } });
    expect(escalations.resolve).toHaveBeenCalledWith({ id: 'p-1', resolverPayload: { outcome: OUTCOME.REJECTED, reason: 'fit', returnTo: 'mounting', note: 'trial crew' } });
  });

  it("packs a unit's second visit to final inspection", async () => {
    const rows = [trialRow(striking(AREA.PACKAGING, 'fit')), packaging('p-0', 'T-1-A-1'), packaging('p-1', 'T-1-A-1')];
    const { ctx, escalations } = crewContext(rows);
    await packUnits({ now: () => NOW })({ ...ctx, lt: { escalations: { ...escalations, searchByFacets: async (q: Record<string, any>) => (q.facets ? { status: 200, data: rows.slice(1) } : { status: 200, data: q.role === ROLE.TRIALS ? [rows[0]] : [rows[2]] }) } } } as never);
    expect(escalations.accumulateByMetadata).toHaveBeenCalledWith(expect.objectContaining({ itemKey: 'T-1-A-1', reciprocal: { id: 'p-1' } }));
    expect(escalations.resolve).not.toHaveBeenCalled();
  });

  it("waits the crew's time, and leaves units of other sales orders and of people-run trials to a person", async () => {
    const people = trialRow({ ...trialProgram({ salesOrderId: 'T-2', trialId: 'T-2' }), crew: CREW.PEOPLE });
    const { ctx, escalations } = crewContext([trialRow(trialProgram()), people, packaging('p-1', 'T-1-A-1', FRESH), packaging('p-2', 'S-1-A-1', RIPE, 'S-1'), packaging('p-3', 'T-2-A-1', RIPE, 'T-2')]);
    expect(await packUnits({ now: () => NOW })(ctx)).toEqual({ counts: { trials: 1, packed: 0, rejected: 0 } });
    expect(escalations.accumulateByMetadata).not.toHaveBeenCalled();
  });

  it('does nothing while no trial runs', async () => {
    const { ctx, escalations } = crewContext([packaging('p-1', 'T-1-A-1')]);
    expect(await packUnits({ now: () => NOW })(ctx)).toEqual({ counts: { trials: 0 } });
    expect(escalations.searchByFacets).toHaveBeenCalledTimes(1);
  });

  it('counts nothing for a write the site refuses', async () => {
    const { ctx, escalations } = crewContext([trialRow(trialProgram()), packaging('p-1', 'T-1-A-1')]);
    escalations.accumulateByMetadata.mockResolvedValue({ status: 409, error: 'bag closed' });
    expect(await packUnits({ now: () => NOW })(ctx)).toEqual({ counts: { trials: 1, packed: 0, rejected: 0 } });
  });
});
