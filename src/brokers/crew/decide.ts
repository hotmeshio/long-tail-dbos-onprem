import { ORDER_STEP, type OrderStep } from '../../modules/constants';
import { PACK_RETURN, ROUTE, STATION_PROCESSES, type PackReason, type TrialProgram } from '../../trials';

const STATION_STEPS: readonly string[] = STATION_PROCESSES;

/** The station before this one, or the same station when it is the first. */
function stationBefore(step: string): OrderStep {
  const at = STATION_STEPS.indexOf(step);
  return (STATION_STEPS[Math.max(0, at - 1)] ?? step) as OrderStep;
}

/**
 * Where the reviewing crew sends a stopped unit. A packer's rejection goes
 * where the packer suggested, a station's stop goes where the trial's route
 * says, and anything else prints again.
 */
export function nextStepOf(program: TrialProgram, stoppedAt: string | null, reason: string | null): OrderStep {
  if (stoppedAt === ORDER_STEP.PACKAGING) return PACK_RETURN[reason as PackReason] ?? ORDER_STEP.PRINTING;
  if (stoppedAt && STATION_STEPS.includes(stoppedAt)) {
    if (program.station.route === ROUTE.REDO) return stoppedAt as OrderStep;
    if (program.station.route === ROUTE.BACK_ONE) return stationBefore(stoppedAt);
  }
  return ORDER_STEP.PRINTING;
}
