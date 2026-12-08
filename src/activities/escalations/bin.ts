import { api } from '@hotmeshio/long-tail';

import { workflowBotId } from '../../config/workflow-bot';
import { ESCALATION_STATUS, ESCALATION_SUBTYPE, ROLE } from '../../modules/constants';

interface RowScope {
  role: string;
  subtype: string;
  /** What the rows are called when the count fails. */
  label: string;
}

const BIN_ROWS: RowScope = { role: ROLE.BIN, subtype: ESCALATION_SUBTYPE.BIN, label: 'bin' };
const PACKAGE_ROWS: RowScope = { role: ROLE.PACKAGING, subtype: ESCALATION_SUBTYPE.PACKAGING, label: 'package' };

async function countRows(scope: RowScope, binKey: string, userId: string, status?: string): Promise<number> {
  const result = await api.escalations.listEscalations({
    role: scope.role,
    subtype: scope.subtype,
    facets: { binKey },
    limit: 1,
    ...(status ? { status } : {}),
  }, { userId });
  if (result.status >= 400) throw new Error(`list ${scope.label} rows for ${binKey}: ${result.error ?? result.status}`);
  return (result.data as { total: number }).total;
}

/**
 * Which fill of a bin is open: every shipped fill counts one, and the open
 * fill is the next. Orders packed while a bin is open share its number.
 */
export async function binGeneration(binKey: string): Promise<number> {
  const userId = await workflowBotId();
  const [all, open] = await Promise.all([
    countRows(BIN_ROWS, binKey, userId),
    countRows(BIN_ROWS, binKey, userId, ESCALATION_STATUS.PENDING),
  ]);
  return all - open + 1;
}

/** How many boxed orders still wait for a scan into this bin. */
export async function waitingPackages(binKey: string): Promise<number> {
  return countRows(PACKAGE_ROWS, binKey, await workflowBotId(), ESCALATION_STATUS.PENDING);
}
