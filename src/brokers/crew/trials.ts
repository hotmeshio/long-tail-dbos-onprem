import type { BrokerContext } from '@hotmeshio/long-tail';

import { ESCALATION_STATUS, ROLE } from '../../modules/constants';
import { CREW, crewSecondsOf, type TrialProgram } from '../../trials';
import { rowsOf, type BrokerRow } from '../rows';

const PAGE = 50;

/** The trials the crew answers for, by sales order and by unit. */
export interface CrewTrials {
  bySalesOrder: Map<string, TrialProgram>;
  byUnit: Map<string, TrialProgram>;
}

/** A trial's program from its row: the data its wait was opened with. */
export function programOfRow(row: BrokerRow): TrialProgram | null {
  try {
    const data = JSON.parse(row.escalation_payload ?? 'null') as { program?: TrialProgram } | null;
    return data?.program?.salesOrderId ? data.program : null;
  } catch {
    return null;
  }
}

/** The running trials, every one or only those whose crew is the brokers. */
export async function runningTrials(lt: BrokerContext['lt'], crewOnly = false): Promise<CrewTrials> {
  const rows = rowsOf(await lt.escalations.searchByFacets({ role: ROLE.TRIALS, status: ESCALATION_STATUS.PENDING, limit: PAGE }));
  const trials: CrewTrials = { bySalesOrder: new Map(), byUnit: new Map() };
  for (const row of rows) {
    const program = programOfRow(row);
    if (!program || (crewOnly && program.crew !== CREW.AUTO)) continue;
    trials.bySalesOrder.set(program.salesOrderId, program);
    for (const unitId of program.units) trials.byUnit.set(unitId, program);
  }
  return trials;
}

/** The running trials whose crew is the brokers; a trial run by people is left to them. */
export const crewTrials = (lt: BrokerContext['lt']) => runningTrials(lt, true);

/** Whether a row has waited the crew's time for its trial. */
export function isRipe(row: BrokerRow, program: TrialProgram, now: number): boolean {
  return now - Date.parse(row.created_at ?? '') >= crewSecondsOf(program) * 1000;
}

/** Pending rows of one queue nobody holds, oldest first. */
export async function openRows(lt: BrokerContext['lt'], role: string): Promise<BrokerRow[]> {
  return rowsOf(await lt.escalations.searchByFacets({
    role,
    status: ESCALATION_STATUS.PENDING,
    available: true,
    orderBy: [{ field: 'created_at', direction: 'asc' }],
    limit: PAGE,
  }));
}

export const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);
