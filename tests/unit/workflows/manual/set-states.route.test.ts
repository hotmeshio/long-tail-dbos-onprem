import { describe, expect, it } from 'vitest';

import { manualRouteOf } from '../../../../src/knowledge';
import { ROLE } from '../../../../src/modules/constants';
import { MANUAL_STEP, SET_OUTCOME } from '../../../../src/modules/manual-line';
import { firstSetState, nextSetState, type SetState } from '../../../../src/workflows/manual/set-states';

/** A route with no trimming: the set goes from gluing straight to quality inspecting. */
const SHORT = manualRouteOf([ROLE.GLUING, ROLE.QUALITY_INSPECTING]);
const at = (step: SetState['step']): SetState => ({ ...firstSetState([{ unitId: 'S-1-A-1', serialNumber: 'PRN-005' }]), step, bagged: true });
const DONE = { outcome: SET_OUTCOME.DONE };

describe('a set follows the route it pinned', () => {
  it('meets the route first station after the harvest, then each station in the route order', () => {
    const harvested = nextSetState({ ...at(MANUAL_STEP.HARVESTING), printed: [{ unitId: 'S-1-A-1', attempt: 1, serialNumber: 'PRN-005' }] }, { failed: [] }, SHORT);
    expect(harvested.step).toBe(ROLE.GLUING);
    expect(nextSetState(at(ROLE.GLUING), DONE, SHORT).step).toBe(ROLE.QUALITY_INSPECTING);
    expect(nextSetState(at(ROLE.QUALITY_INSPECTING), DONE, SHORT).step).toBe(MANUAL_STEP.DONE);
  });

  it('goes back only to a step the route lets the station send it to, else stops for a person', () => {
    const back = { outcome: SET_OUTCOME.PROBLEM, reason: 'bond-failed' };
    expect(nextSetState(at(ROLE.QUALITY_INSPECTING), { ...back, sendBackTo: ROLE.GLUING }, SHORT).step).toBe(ROLE.GLUING);
    expect(nextSetState(at(ROLE.QUALITY_INSPECTING), { ...back, sendBackTo: ROLE.HAND_TRIMMING }, SHORT)).toMatchObject({
      step: MANUAL_STEP.REVIEWING, stoppedAt: ROLE.QUALITY_INSPECTING, reason: 'bond-failed',
    });
  });

  it('leaves review only for a station on the route', () => {
    const review = { ...at(MANUAL_STEP.REVIEWING), stoppedAt: ROLE.GLUING, reason: 'x' };
    expect(nextSetState(review, { next: ROLE.HAND_TRIMMING }, SHORT)).toBe(review);
    expect(nextSetState(review, { next: ROLE.QUALITY_INSPECTING }, SHORT).step).toBe(ROLE.QUALITY_INSPECTING);
  });
});
