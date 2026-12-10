import { describe, expect, it } from 'vitest';

import { nextStepOf } from '../../../../src/brokers/crew';
import { ROUTE, type Route } from '../../../../src/trials';
import { trialProgram } from '../../../helpers/trial-program';

const routed = (route: Route) => ({ ...trialProgram(), station: { rate: 0, kind: 'any', at: 'any' as const, route } });

describe('nextStepOf', () => {
  it("sends a packer's rejection where the packer suggested, and an unknown reason to print again", () => {
    expect(['cosmetic', 'fit', 'prescription', 'damaged', 'other'].map((reason) => nextStepOf(trialProgram(), 'packaging', reason)))
      .toEqual(['edging', 'mounting', 'printing', 'printing', 'printing']);
  });

  it("sends a station's stop by the trial's route", () => {
    expect(['edging', 'mounting', 'inspecting'].map((at) => nextStepOf(routed(ROUTE.BACK_ONE), at, '201'))).toEqual(['edging', 'edging', 'mounting']);
    expect(['edging', 'mounting', 'inspecting'].map((at) => nextStepOf(routed(ROUTE.REDO), at, '201'))).toEqual(['edging', 'mounting', 'inspecting']);
    expect(nextStepOf(routed(ROUTE.REPRINT), 'mounting', '201')).toBe('printing');
  });

  it('prints anything else again', () => {
    expect(nextStepOf(trialProgram(), 'printing', 'failed')).toBe('printing');
    expect(nextStepOf(trialProgram(), null, null)).toBe('printing');
  });
});
