import type { BrokerContext, BrokerPass } from '@hotmeshio/long-tail';

import { log } from '../../lib/logger';
import { LOG_EVENTS, ROLE } from '../../modules/constants';
import type { TrialProgram } from '../../trials';
import type { BrokerRow } from '../rows';
import { crewTrials, isRipe, openRows, text, type CrewTrials } from './trials';

/** The servicing and trial queues the servicing crew reads and writes. */
export const SERVICING_ROLES = [ROLE.PRINT_SERVICING, ROLE.GANTRY_SERVICING, ROLE.STATION_SERVICING, ROLE.TRIALS];
/** The machines' servicing queues. */
const MACHINE_QUEUES = [ROLE.PRINT_SERVICING, ROLE.GANTRY_SERVICING, ROLE.STATION_SERVICING];

const CREW_NOTE = 'trial crew';

/**
 * The trial a machine's row answers to: the trial of the unit aboard, or, for
 * a machine with no unit aboard, any running trial. A unit of no trial is left
 * to a person.
 */
function trialOf(row: BrokerRow, trials: CrewTrials): TrialProgram | undefined {
  const unitId = text(row.metadata?.unitId);
  if (unitId) return trials.byUnit.get(unitId);
  return trials.bySalesOrder.values().next().value;
}

/** What the crew signs: the plate on the bed, and for a paused print whether it resumes. */
function serviceOf(row: BrokerRow, program: TrialProgram): Record<string, unknown> {
  const md = row.metadata ?? {};
  if (row.role !== ROLE.PRINT_SERVICING) return { note: CREW_NOTE };
  return {
    ...(md.printAboard ? { print: program.printer.onPause } : {}),
    ...(text(md.carrierId) ? { carrierId: md.carrierId } : {}),
    note: CREW_NOTE,
  };
}

/**
 * Stand in for the people who service machines while trials run. A printer,
 * the gantry or a station that has waited the crew's time is signed back; a
 * paused print resumes or is called lost as its trial says.
 */
export function serviceMachines(settings: { now?: () => number } = {}) {
  const now = settings.now ?? Date.now;
  return async ({ lt, signal }: BrokerContext): Promise<BrokerPass> => {
    const trials = await crewTrials(lt);
    if (!trials.bySalesOrder.size) return { counts: { trials: 0 } };
    let serviced = 0;
    for (const role of MACHINE_QUEUES) {
      for (const row of await openRows(lt, role)) {
        if (signal.aborted) break;
        const program = trialOf({ ...row, role }, trials);
        if (!program || !isRipe(row, program, now())) continue;
        const result = await lt.escalations.resolve({ id: row.id, resolverPayload: serviceOf({ ...row, role }, program) });
        if (result.status >= 400) {
          log(LOG_EVENTS.CREW_FAILED, { crew: 'servicing', machine: row.metadata?.serialNumber, error: result.error ?? result.status });
          continue;
        }
        log(LOG_EVENTS.CREW_ACTED, { crew: 'servicing', trialId: program.trialId, machine: row.metadata?.serialNumber });
        serviced += 1;
      }
    }
    return { counts: { trials: trials.bySalesOrder.size, serviced } };
  };
}
