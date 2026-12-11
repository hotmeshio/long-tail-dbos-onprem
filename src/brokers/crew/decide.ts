import { ORDER_STEP, type OrderStep } from '../../modules/constants';
import { PACK_RETURN, ROUTE, STATION_PROCESSES, type PackReason, type TrialProgram } from '../../trials';

/** The station before this one on the route, or the same station when it is the first. */
function stationBefore(stations: readonly string[], step: string): OrderStep {
  const at = stations.indexOf(step);
  return (stations[Math.max(0, at - 1)] ?? step) as OrderStep;
}

/**
 * Where the reviewing crew sends a stopped unit. A packer's rejection goes
 * where the packer suggested, a station's stop goes where the trial's route
 * says along the unit's route, and anything else prints again.
 */
export function nextStepOf(
  program: TrialProgram, stoppedAt: string | null, reason: string | null, stations: readonly string[] = STATION_PROCESSES,
): OrderStep {
  if (stoppedAt === ORDER_STEP.PACKAGING) return PACK_RETURN[reason as PackReason] ?? ORDER_STEP.PRINTING;
  if (stoppedAt && stations.includes(stoppedAt)) {
    if (program.station.route === ROUTE.REDO) return stoppedAt as OrderStep;
    if (program.station.route === ROUTE.BACK_ONE) return stationBefore(stations, stoppedAt);
  }
  return ORDER_STEP.PRINTING;
}
