import { describe, expect, it } from 'vitest';

import { MANUAL_CREW_ROLES, workSets } from '../../../../src/brokers/crew';
import type { BrokerRow } from '../../../../src/brokers/rows';
import { ROLE } from '../../../../src/modules/constants';
import { FRAME_VERDICT, HARVEST_PHASE, MANUAL_STEP, PRINTER_VERDICT, SET_OUTCOME } from '../../../../src/modules/manual-line';
import { AREA, FRAME_FAIL_REASON, MANUAL_FAULT, SEND_BACK } from '../../../../src/trials';
import { FRESH, NOW, RIPE, crewContext, trialRow } from '../../../helpers/crew-rig';
import { striking, trialProgram } from '../../../helpers/trial-program';

const FRAMES = ['T-1-A-1', 'T-1-A-2'];
const setRow = (id: string, role: string, metadata: Record<string, unknown> = {}, createdAt = RIPE, salesOrderId = 'T-1'): BrokerRow =>
  ({ id, role, created_at: createdAt, metadata: { salesOrderId, line: 'line-02', ...metadata } });
const start = (id: string) => setRow(id, ROLE.BATCH_HARVESTING, { phase: HARVEST_PHASE.START, frames: FRAMES });
const walkRow = (id: string) => setRow(id, ROLE.BATCH_HARVESTING, { phase: HARVEST_PHASE.WALK, frames: FRAMES });
const frameRow = (id: string, unitId: string): BrokerRow => ({ id, role: ROLE.PRINT_HARVESTING, created_at: RIPE, metadata: { salesOrderId: 'T-1', unitId, serialNumber: 'PRN-005', attempt: 1 } });
const GOOD = { frame: FRAME_VERDICT.GOOD, printer: PRINTER_VERDICT.KEEP, note: 'trial crew' };
const BAD = { frame: FRAME_VERDICT.BAD, failReason: FRAME_FAIL_REASON, printer: PRINTER_VERDICT.KEEP, note: 'trial crew' };
const checklist = { status: 200, data: { lookups: [{ domain: 'manual-line', key: 'checks-gluing', data: { items: [{ id: 'hinge-bond' }, { id: 'nose-pads' }] } }] } };
const answers = (resolve: { mock: { calls: Array<[{ id: string; resolverPayload?: Record<string, unknown> }]> } }) =>
  Object.fromEntries(resolve.mock.calls.map(([call]) => [call.id, call.resolverPayload]));

describe('workSets', () => {
  it("reads the manual line's queues and the trial queue", () => {
    expect(MANUAL_CREW_ROLES).toEqual([
      ROLE.BATCH_HARVESTING, ROLE.GLUING, ROLE.HAND_TRIMMING, ROLE.QUALITY_INSPECTING, ROLE.MANUAL_REVIEWING, ROLE.PRINT_HARVESTING, ROLE.TRIALS,
    ]);
  });

  it('starts a harvest, glues, trims and passes a trial set, ticking every check on the checklist each row pinned', async () => {
    const { ctx, escalations } = crewContext([
      trialRow(trialProgram()),
      start('h-1'),
      setRow('g-1', ROLE.GLUING), setRow('t-1', ROLE.HAND_TRIMMING), setRow('q-1', ROLE.QUALITY_INSPECTING),
    ]);
    escalations.getLookups.mockResolvedValue(checklist);
    expect(await workSets({ now: () => NOW })(ctx)).toEqual({ counts: { trials: 1, worked: 4 } });
    const answered = answers(escalations.resolve);
    expect(answered['h-1']).toEqual({ note: 'trial crew' });
    expect(answered['g-1']).toEqual({ outcome: SET_OUTCOME.DONE, checks: { 'hinge-bond': true, 'nose-pads': true }, note: 'trial crew' });
    expect(answered['q-1']).toMatchObject({ outcome: SET_OUTCOME.DONE });
  });

  it('walks a harvest it started: answers each frame it holds, then closes the walk', async () => {
    const { ctx, escalations } = crewContext([
      trialRow(trialProgram()), walkRow('w-1'), frameRow('f-1', 'T-1-A-1'), frameRow('f-2', 'T-1-A-2'),
    ]);
    expect(await workSets({ now: () => NOW })(ctx)).toEqual({ counts: { trials: 1, worked: 3 } });
    expect(answers(escalations.resolve)).toEqual({ 'f-1': GOOD, 'f-2': GOOD, 'w-1': { note: 'trial crew' } });
    expect(escalations.resolve.mock.calls.at(-1)?.[0].id).toBe('w-1');
  });

  it('turns the frames of the first harvest down when the trial programs it, and not the second', async () => {
    const program = striking(AREA.MANUAL, MANUAL_FAULT.FRAME_FAILED);
    const first = crewContext([trialRow(program), start('h-1'), walkRow('w-1'), frameRow('f-1', 'T-1-A-1'), frameRow('f-2', 'T-1-A-2')]);
    await workSets({ now: () => NOW })(first.ctx);
    expect(answers(first.escalations.resolve)).toMatchObject({ 'f-1': BAD, 'f-2': BAD });

    const second = crewContext([trialRow(program), start('h-0'), start('h-1'), walkRow('w-2'), frameRow('f-3', 'T-1-A-2')]);
    await workSets({ now: () => NOW })(second.ctx);
    expect(answers(second.escalations.resolve)['f-3']).toEqual(GOOD);
  });

  it('sends the set back to trimming from its first quality inspection when the trial programs it', async () => {
    const { ctx, escalations } = crewContext([trialRow(striking(AREA.MANUAL, MANUAL_FAULT.SENT_BACK)), setRow('q-1', ROLE.QUALITY_INSPECTING)]);
    await workSets({ now: () => NOW })(ctx);
    expect(answers(escalations.resolve)['q-1']).toEqual({ outcome: SET_OUTCOME.PROBLEM, reason: SEND_BACK.REASON, sendBackTo: SEND_BACK.TO, note: 'trial crew' });
  });

  it('sends a stopped set back to the station it stopped at, or prints its frames again', async () => {
    const { ctx, escalations } = crewContext([
      trialRow(trialProgram()),
      setRow('r-1', ROLE.MANUAL_REVIEWING, { stoppedAt: ROLE.HAND_TRIMMING }),
      setRow('r-2', ROLE.MANUAL_REVIEWING, { stoppedAt: MANUAL_STEP.HARVESTING }),
    ]);
    await workSets({ now: () => NOW })(ctx);
    expect(answers(escalations.resolve)).toEqual({ 'r-1': { next: ROLE.HAND_TRIMMING, note: 'trial crew' }, 'r-2': { next: MANUAL_STEP.PRINTING, note: 'trial crew' } });
  });

  it("waits the crew's time, and leaves other sales orders and the gantry's harvests to people", async () => {
    const { ctx, escalations } = crewContext([
      trialRow(trialProgram()),
      setRow('g-1', ROLE.GLUING, {}, FRESH),
      setRow('g-2', ROLE.GLUING, {}, RIPE, 'S-1001'),
      { id: 'h-9', role: ROLE.HARVESTING, created_at: RIPE, metadata: { serialNumber: 'PRN-001', unitId: 'T-1-A-1' } },
    ]);
    expect(await workSets({ now: () => NOW })(ctx)).toEqual({ counts: { trials: 1, worked: 0 } });
    expect(escalations.resolve).not.toHaveBeenCalled();
  });

  it("ticks every add-on check a station's row embeds", async () => {
    const addonChecks = [{ id: 'addon:T-1-A:temple-engraving', label: 'x' }, { id: 'addon:T-1-A:textured-finish', label: 'y' }];
    const row = { ...setRow('q-1', ROLE.QUALITY_INSPECTING), envelope: JSON.stringify({ addonChecks }) };
    const { ctx, escalations } = crewContext([trialRow(trialProgram()), row]);
    escalations.getLookups.mockResolvedValue(checklist);
    await workSets({ now: () => NOW })(ctx);
    expect(answers(escalations.resolve)['q-1']).toMatchObject({ addonChecks: { 'addon:T-1-A:temple-engraving': true, 'addon:T-1-A:textured-finish': true } });
  });

  it('does nothing while no trial runs', async () => {
    const { ctx, escalations } = crewContext([setRow('g-1', ROLE.GLUING)]);
    expect(await workSets({ now: () => NOW })(ctx)).toEqual({ counts: { trials: 0 } });
    expect(escalations.resolve).not.toHaveBeenCalled();
  });
});
