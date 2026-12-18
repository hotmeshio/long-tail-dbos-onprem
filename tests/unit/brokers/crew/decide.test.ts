import { describe, expect, it } from 'vitest';

import { nextStepOf } from '../../../../src/brokers/crew';
import { ROUTE, type Route } from '../../../../src/trials';
import { trialProgram } from '../../../helpers/trial-program';

const routed = (route: Route) => ({ ...trialProgram(), station: { rate: 0, kind: 'any', at: 'any' as const, route } });

describe('nextStepOf', () => {
  it("sends a packer's rejection where the packer suggested, and an unknown reason to print again", () => {
    expect(['cosmetic', 'fit', 'prescription', 'damaged', 'other'].map((reason) => nextStepOf(trialProgram(), 'packaging', reason)))
      .toEqual(['trimming', 'covering', 'printing', 'printing', 'printing']);
  });

  it("sends a station's stop by the trial's route", () => {
    expect(['covering', 'trimming'].map((at) => nextStepOf(routed(ROUTE.BACK_ONE), at, '201'))).toEqual(['covering', 'covering']);
    expect(['covering', 'trimming'].map((at) => nextStepOf(routed(ROUTE.REDO), at, '201'))).toEqual(['covering', 'trimming']);
    expect(nextStepOf(routed(ROUTE.REPRINT), 'covering', '201')).toBe('printing');
  });

  it('sends a station\'s stop back one along the stations given', () => {
    const stations = ['trimming', 'covering', 'inspecting'];
    expect(stations.map((at) => nextStepOf(routed(ROUTE.BACK_ONE), at, '201', stations))).toEqual(['trimming', 'trimming', 'covering']);
    expect(nextStepOf(routed(ROUTE.BACK_ONE), 'polishing', '201', stations)).toBe('printing');
  });

  it('prints anything else again', () => {
    expect(nextStepOf(trialProgram(), 'printing', 'failed')).toBe('printing');
    expect(nextStepOf(trialProgram(), null, null)).toBe('printing');
  });
});
