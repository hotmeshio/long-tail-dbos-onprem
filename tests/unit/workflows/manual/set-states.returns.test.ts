import { describe, expect, it } from 'vitest';

import { ROLE } from '../../../../src/modules/constants';
import { MANUAL_STEP, SET_OUTCOME } from '../../../../src/modules/manual-line';
import { MANUAL_ROUTE } from '../../../../src/knowledge';
import { firstSetState, nextSetState as nextOn, type SetResolution, type SetState } from '../../../../src/workflows/manual/set-states';

const nextSetState = (state: SetState, resolution: SetResolution | null | false) => nextOn(state, resolution, MANUAL_ROUTE.data);

const FRAMES = [{ unitId: 'S-1-A-1', serialNumber: 'PRN-005' }, { unitId: 'S-1-A-2', serialNumber: 'PRN-006' }];
const at = (step: SetState['step']): SetState => ({ ...firstSetState(FRAMES), step, toPrint: [], bagged: true });
const problem = (sendBackTo?: string, frames?: string[]) => ({ outcome: SET_OUTCOME.PROBLEM, reason: 'rough-finish', sendBackTo, frames }) as never;

describe('a manual set sent back', () => {
  it('goes back as one set to the earlier station a station names', () => {
    expect(nextSetState(at(ROLE.QUALITY_INSPECTING), problem(ROLE.HAND_TRIMMING)).step).toBe(ROLE.HAND_TRIMMING);
    expect(nextSetState(at(ROLE.HAND_TRIMMING), problem(ROLE.GLUING)).step).toBe(ROLE.GLUING);
  });

  it('prints the frames a station names again, and every frame when it names none', () => {
    const some = nextSetState(at(ROLE.QUALITY_INSPECTING), problem(MANUAL_STEP.PRINTING, ['S-1-A-2']));
    expect(some).toMatchObject({ step: MANUAL_STEP.PRINTING, toPrint: ['S-1-A-2'], bagged: true });
    expect(some.frames).toEqual([{ unitId: 'S-1-A-1', attempt: 1, serialNumber: 'PRN-005' }, { unitId: 'S-1-A-2', attempt: 2 }]);
    expect(nextSetState(at(ROLE.GLUING), problem(MANUAL_STEP.PRINTING)).toPrint).toEqual(['S-1-A-1', 'S-1-A-2']);
  });

  it('stops for a person when a station sends the set forward or nowhere', () => {
    const forward = nextSetState(at(ROLE.GLUING), problem(ROLE.QUALITY_INSPECTING));
    expect(forward).toMatchObject({ step: MANUAL_STEP.REVIEWING, stoppedAt: ROLE.GLUING, reason: 'rough-finish' });
    expect(nextSetState(at(ROLE.HAND_TRIMMING), problem()).step).toBe(MANUAL_STEP.REVIEWING);
  });

  it('stops for a person when a station answers with no outcome', () => {
    expect(nextSetState(at(ROLE.GLUING), { note: 'hm' })).toMatchObject({ step: MANUAL_STEP.REVIEWING, reason: 'hand-gluing was answered without an outcome' });
  });

  it('stops when a wait is cancelled or expires, suggesting a reprint of the frames on the printers', () => {
    const harvesting = { ...at(MANUAL_STEP.HARVESTING), printed: [{ unitId: 'S-1-A-1', attempt: 1, serialNumber: 'PRN-005' }] };
    expect(nextSetState(harvesting, null)).toMatchObject({
      step: MANUAL_STEP.REVIEWING, reason: 'the harvesting wait was cancelled', suggested: MANUAL_STEP.PRINTING, suggestedFrames: ['S-1-A-1'],
    });
    expect(nextSetState(at(ROLE.HAND_TRIMMING), false)).toMatchObject({ step: MANUAL_STEP.REVIEWING, reason: 'the hand-trimming wait expired' });
  });
});

describe('manual reviewing', () => {
  const stopped = nextSetState(at(ROLE.HAND_TRIMMING), false);

  it('sends the set to the station a person picks, and leaves the stop behind', () => {
    const moved = nextSetState(stopped, { next: ROLE.GLUING });
    expect(moved.step).toBe(ROLE.GLUING);
    expect(moved).not.toHaveProperty('stoppedAt');
    expect(moved).not.toHaveProperty('reason');
  });

  it('prints the frames a person picks again, else the frames suggested, else every frame', () => {
    expect(nextSetState(stopped, { next: MANUAL_STEP.PRINTING, frames: ['S-1-A-1'] }).toPrint).toEqual(['S-1-A-1']);
    expect(nextSetState({ ...stopped, suggestedFrames: ['S-1-A-2'] }, { next: MANUAL_STEP.PRINTING }).toPrint).toEqual(['S-1-A-2']);
    expect(nextSetState(stopped, { next: MANUAL_STEP.PRINTING }).toPrint).toEqual(['S-1-A-1', 'S-1-A-2']);
  });

  it('asks again when the review ends with no choice', () => {
    expect(nextSetState(stopped, null)).toBe(stopped);
    expect(nextSetState(stopped, { next: 'done' as never })).toBe(stopped);
  });
});
