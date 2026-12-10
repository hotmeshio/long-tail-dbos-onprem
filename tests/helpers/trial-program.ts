import { Programs } from '../../mock/program';
import { ANY, CREW, ON_PAUSE, ROUTE, type Area, type TrialProgram } from '../../src/trials';

/** A trial program with nothing programmed: every area at 0%. */
export function trialProgram(overrides: Partial<TrialProgram> = {}): TrialProgram {
  return {
    trialId: 'T-1',
    salesOrderId: 'T-1',
    flavor: 'custom',
    seed: 7,
    units: ['A-1042', 'A-1042-1', 'T-1-A-1', 'T-1-A-2'],
    faultAttempts: 1,
    crew: CREW.AUTO,
    printer: { rate: 0, kind: ANY, onPause: ON_PAUSE.RESUME },
    gantry: { rate: 0, kind: ANY },
    station: { rate: 0, kind: ANY, at: ANY, route: ROUTE.BACK_ONE },
    packaging: { rate: 0, kind: ANY },
    ...overrides,
  };
}

/** A program where one area always meets one fault. */
export function striking(area: Area, kind: string, overrides: Partial<TrialProgram> = {}): TrialProgram {
  const base = trialProgram(overrides);
  return { ...base, [area]: { ...base[area], rate: 100, kind } };
}

/** The floor's programs, holding one trial. */
export function programsOf(program: TrialProgram): Programs {
  const programs = new Programs('site-1');
  programs.take(program);
  return programs;
}
