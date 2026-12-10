import { describe, expect, it } from 'vitest';

import { crewTrials, isRipe, programOfRow } from '../../../../src/brokers/crew';
import { ROLE } from '../../../../src/modules/constants';
import { CREW, FAST_PACE } from '../../../../src/trials';
import { NOW, crewContext, trialRow } from '../../../helpers/crew-rig';
import { refusedRead } from '../../../helpers/fake-broker-context';
import { trialProgram } from '../../../helpers/trial-program';

describe('crew trials', () => {
  it("reads a trial's program from the data its row opened with", () => {
    const program = trialProgram();
    expect(programOfRow(trialRow(program))).toEqual(program);
    expect(programOfRow({ id: 'x', escalation_payload: 'not json' })).toBeNull();
    expect(programOfRow({ id: 'x', escalation_payload: '{"other":1}' })).toBeNull();
    expect(programOfRow({ id: 'x' })).toBeNull();
  });

  it('keeps the running trials the crew answers for, by sales order and unit', async () => {
    const people = { ...trialProgram({ salesOrderId: 'T-2', units: ['T-2-A-1'] }), crew: CREW.PEOPLE };
    const { ctx, escalations } = crewContext([trialRow(trialProgram()), trialRow(people), { id: 'bad', role: ROLE.TRIALS }]);
    const trials = await crewTrials(ctx.lt);
    expect([...trials.bySalesOrder.keys()]).toEqual(['T-1']);
    expect(trials.byUnit.get('T-1-A-1')?.salesOrderId).toBe('T-1');
    expect(trials.byUnit.has('T-2-A-1')).toBe(false);
    expect(escalations.searchByFacets).toHaveBeenCalledWith({ role: ROLE.TRIALS, status: 'pending', limit: 50 });
  });

  it('fails the pass when the read is refused', async () => {
    const { ctx, escalations } = crewContext([]);
    escalations.searchByFacets.mockResolvedValue(refusedRead());
    await expect(crewTrials(ctx.lt)).rejects.toThrow('read escalations: forbidden');
  });

  it("is ripe once a row has waited the crew's time: the trial's pace, or the floor's", () => {
    const at = (seconds: number) => ({ id: 'r', created_at: new Date(NOW - seconds * 1000).toISOString() });
    const fast = { ...trialProgram(), pace: FAST_PACE };
    expect([isRipe(at(2), fast, NOW), isRipe(at(3), fast, NOW)]).toEqual([false, true]);
    expect([isRipe(at(29), trialProgram(), NOW), isRipe(at(30), trialProgram(), NOW)]).toEqual([false, true]);
  });
});
