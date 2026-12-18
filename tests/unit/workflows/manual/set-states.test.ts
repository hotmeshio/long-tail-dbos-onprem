import { describe, expect, it } from 'vitest';

import { ROLE } from '../../../../src/modules/constants';
import { MANUAL_STEP, SET_OUTCOME } from '../../../../src/modules/manual-line';
import { MANUAL_ROUTE } from '../../../../src/knowledge';
import { firstSetState, isSetDone, nextSetState as nextOn, type SetResolution, type SetState } from '../../../../src/workflows/manual/set-states';

const nextSetState = (state: SetState, resolution: SetResolution | null | false) => nextOn(state, resolution, MANUAL_ROUTE.data);

const FRAMES = [
  { unitId: 'S-1-A-1', serialNumber: 'PRN-005' },
  { unitId: 'S-1-A-2', serialNumber: 'PRN-006' },
  { unitId: 'S-1-B-1', serialNumber: 'PRN-007' },
];
const IDS = FRAMES.map((frame) => frame.unitId);
const printedAll = { prints: FRAMES.map(({ unitId, serialNumber }) => ({ unitId, attempt: 1, printed: true, serialNumber })) };
const done = { outcome: SET_OUTCOME.DONE, checks: { a: true } };

/** Run a set through a list of answers, one per wait. */
const walk = (answers: Array<Parameters<typeof nextSetState>[1]>, from: SetState = firstSetState(FRAMES)) =>
  answers.reduce((state, answer) => nextSetState(state, answer), from);

describe('a manual set', () => {
  it('starts printing every frame on the printer its sales order reserved', () => {
    const state = firstSetState(FRAMES);
    expect(state).toMatchObject({ step: MANUAL_STEP.PRINTING, toPrint: IDS, bagged: false });
    expect(state.frames).toEqual(FRAMES.map((frame) => ({ ...frame, attempt: 1 })));
  });

  it('goes to the harvester once every frame is printed, with each frame on its printer', () => {
    const state = walk([printedAll]);
    expect(state.step).toBe(MANUAL_STEP.HARVESTING);
    expect(state.printed).toEqual(FRAMES.map(({ unitId, serialNumber }) => ({ unitId, attempt: 1, serialNumber })));
  });

  it('rides gluing, trimming and quality inspecting as one set, and is done when quality inspecting passes it', () => {
    const steps: string[] = [];
    let state = firstSetState(FRAMES);
    for (const answer of [printedAll, { failed: [] }, done, done, done]) {
      state = nextSetState(state, answer);
      steps.push(state.step);
    }
    expect(steps).toEqual([MANUAL_STEP.HARVESTING, ROLE.GLUING, ROLE.HAND_TRIMMING, ROLE.QUALITY_INSPECTING, MANUAL_STEP.DONE]);
    expect(isSetDone(state)).toBe(true);
    expect(state.bagged).toBe(true);
  });

  it('prints only the frames turned down again while the bag waits by printing, then harvests them into the same bag', () => {
    const reprinting = walk([printedAll, { failed: ['S-1-A-2'], failReasons: { 'S-1-A-2': 'first-layer' } }]);
    expect(reprinting).toMatchObject({ step: MANUAL_STEP.PRINTING, toPrint: ['S-1-A-2'], bagged: true, printed: [] });
    expect(reprinting.frames.find((frame) => frame.unitId === 'S-1-A-2')).toEqual({ unitId: 'S-1-A-2', attempt: 2 });
    expect(reprinting.frames.find((frame) => frame.unitId === 'S-1-A-1')?.attempt).toBe(1);

    const again = walk([{ prints: [{ unitId: 'S-1-A-2', attempt: 2, printed: true, serialNumber: 'PRN-008' }] }], reprinting);
    expect(again).toMatchObject({ step: MANUAL_STEP.HARVESTING, bagged: true, printed: [{ unitId: 'S-1-A-2', attempt: 2, serialNumber: 'PRN-008' }] });
    expect(walk([{ failed: [] }], again).step).toBe(ROLE.GLUING);
  });

  it('ignores a failed frame that was not on the printers this harvest', () => {
    expect(walk([printedAll, { failed: ['S-9-Z-1'] }]).step).toBe(ROLE.GLUING);
  });

  it('keeps the attempt a frame printed on after its print run printed it again', () => {
    const state = walk([{ prints: [
      { unitId: 'S-1-A-1', attempt: 2, printed: true, serialNumber: 'PRN-008' },
      { unitId: 'S-1-A-2', attempt: 1, printed: true, serialNumber: 'PRN-006' },
      { unitId: 'S-1-B-1', attempt: 1, printed: true, serialNumber: 'PRN-007' },
    ] }]);
    expect(state.frames[0]).toEqual({ unitId: 'S-1-A-1', attempt: 2 });
    expect(state.printed[0]).toEqual({ unitId: 'S-1-A-1', attempt: 2, serialNumber: 'PRN-008' });
  });

  it('harvests the frames that printed, then stops for a person when a frame could not print', () => {
    const prints = { prints: [...printedAll.prints.slice(0, 2), { unitId: 'S-1-B-1', attempt: 3, printed: false, code: 'print-failed' }] };
    const harvesting = walk([prints]);
    expect(harvesting).toMatchObject({ step: MANUAL_STEP.HARVESTING, unprinted: ['S-1-B-1'] });
    expect(harvesting.printed.map((frame) => frame.unitId)).toEqual(['S-1-A-1', 'S-1-A-2']);
    const stopped = walk([{ failed: [] }], harvesting);
    expect(stopped).toMatchObject({
      step: MANUAL_STEP.REVIEWING, stoppedAt: MANUAL_STEP.HARVESTING, suggested: MANUAL_STEP.PRINTING, suggestedFrames: ['S-1-B-1'], bagged: true,
    });
  });

  it('stops straight away when no frame could print', () => {
    const state = walk([{ prints: [{ unitId: 'S-1-A-1', attempt: 1, printed: false, code: 'no printer was reserved' }] }]);
    expect(state).toMatchObject({ step: MANUAL_STEP.REVIEWING, stoppedAt: MANUAL_STEP.PRINTING, reason: 'S-1-A-1 could not print' });
  });
});
