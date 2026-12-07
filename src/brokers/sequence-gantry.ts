import { Machines, type BrokerContext, type BrokerPass } from '@hotmeshio/long-tail';

import { ESCALATION_STATUS, GANTRY_HOLD_MINUTES, GANTRY_STATE, ROLE, ROW_TYPE } from '../modules/constants';
import { nextStop, type GantryStop } from '../policy/next-stop';
import { rowsOf, type BrokerRow } from './rows';

const PAGE = 50;

interface Stop extends GantryStop {
  row: BrokerRow;
}

const stopOf = (row: BrokerRow): Stop => ({
  id: row.id,
  position: Number(row.metadata?.position ?? 0),
  waitingSince: String(row.metadata?.completedAt ?? row.created_at ?? ''),
  row,
});

/** Send the free gantry to the printer the policy chooses. */
export async function sequenceGantry({ lt, signal }: BrokerContext): Promise<BrokerPass> {
  const offers = rowsOf(await lt.escalations.searchByFacets({
    role: ROLE.GANTRY,
    status: ESCALATION_STATUS.PENDING,
    subtypes: [GANTRY_STATE.WAITING],
    limit: 1,
  }));
  const gantry = offers[0];
  const signalKey = gantry?.signal_key ?? (gantry?.metadata?.signalKey as string | undefined);
  if (!gantry || !signalKey || signal.aborted) return { counts: { free: 0, sent: 0 } };

  const [harvests, plates] = await Promise.all([
    lt.escalations.listAvailable({ role: ROLE.HARVESTING, type: ROW_TYPE.NEED, limit: PAGE }),
    lt.escalations.listAvailable({ role: ROLE.PLATING, type: ROW_TYPE.NEED, limit: PAGE }),
  ]);
  const stops = [...rowsOf(harvests), ...rowsOf(plates)].map(stopOf);
  const stop = nextStop(Number(gantry.metadata?.position ?? 0), stops);
  if (!stop) return { counts: { free: 1, stops: 0, sent: 0 } };

  const facets = stop.row.metadata ?? {};
  const result = await lt.escalations.bind({
    need: { id: stop.id, holdMinutes: GANTRY_HOLD_MINUTES, metadata: { gantry: gantry.metadata?.serialNumber } },
    offer: {
      signalKey,
      payload: {
        needId: stop.id,
        serialNumber: facets.serialNumber,
        machineId: facets.machineId,
        position: stop.position,
        kind: facets.kind,
        reload: facets.reload === true,
        plateSerial: facets.plateSerial ?? null,
        orderId: facets.orderId ?? null,
      },
    },
    assignee: Machines.controllerName(String(gantry.metadata?.siteId ?? ''), String(gantry.metadata?.fleetId ?? '')),
  });
  const sent = (result as { data?: { bound?: boolean } }).data?.bound ? 1 : 0;
  return { counts: { free: 1, stops: stops.length, sent } };
}
