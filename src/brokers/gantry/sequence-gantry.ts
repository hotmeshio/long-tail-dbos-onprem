import type { BrokerContext, BrokerPass } from '@hotmeshio/long-tail';

import { ESCALATION_STATUS, GANTRY_HOLD_MINUTES, GANTRY_STATE, ROLE, ROW_TYPE } from '../../modules/constants';
import { nextStop, type GantryStop } from './next-stop';
import { fleetAccountOf, rowsOf, type BrokerRow } from '../rows';

const PAGE = 50;

interface Stop extends GantryStop {
  row: BrokerRow;
  harvest: boolean;
}

const stopOf = (harvest: boolean) => (row: BrokerRow): Stop => ({
  id: row.id,
  position: Number(row.metadata?.position ?? 0),
  waitingSince: String(row.metadata?.completedAt ?? row.created_at ?? ''),
  row,
  harvest,
});

/** A printed plate comes off before an empty bed is plated: the plates are only the gantry's choice when no print waits. */
const harvestsFirst = (stops: Stop[]): Stop[] => (stops.some((stop) => stop.harvest) ? stops.filter((stop) => stop.harvest) : stops);

/** The most gantries one pass sends: one per line. */
const GANTRIES = 20;

/** The line a row's machine serves, as the registry stamps it; empty for a machine that names none. */
const lineOf = (row: BrokerRow): string => String(row.metadata?.line ?? '');

/** Send the free gantry on each line to the printer on that line the policy chooses, a harvest before any plating. */
export async function sequenceGantry({ lt, signal }: BrokerContext): Promise<BrokerPass> {
  const offers = rowsOf(await lt.escalations.searchByFacets({
    role: ROLE.GANTRY,
    status: ESCALATION_STATUS.PENDING,
    subtypes: [GANTRY_STATE.WAITING],
    limit: GANTRIES,
  })).filter((row) => row.signal_key ?? row.metadata?.signalKey);
  if (!offers.length || signal.aborted) return { counts: { free: 0, sent: 0 } };

  const [harvests, plates] = await Promise.all([
    lt.escalations.listAvailable({ role: ROLE.HARVESTING, type: ROW_TYPE.NEED, limit: PAGE }),
    lt.escalations.listAvailable({ role: ROLE.PLATING, type: ROW_TYPE.NEED, limit: PAGE }),
  ]);
  const stops = [...rowsOf(harvests).map(stopOf(true)), ...rowsOf(plates).map(stopOf(false))];

  let sent = 0;
  for (const gantry of offers) {
    if (signal.aborted) break;
    const line = lineOf(gantry);
    const stop = nextStop(Number(gantry.metadata?.position ?? 0), harvestsFirst(stops.filter((s) => lineOf(s.row) === line)));
    if (stop && (await sendGantry(lt, gantry, stop))) sent++;
  }
  return { counts: { free: offers.length, stops: stops.length, sent } };
}

/** Bind the printer's need to the gantry, as one action; false when another pass took either first. */
async function sendGantry(lt: BrokerContext['lt'], gantry: BrokerRow, stop: Stop): Promise<boolean> {
  const facets = stop.row.metadata ?? {};
  const result = await lt.escalations.bind({
    need: { id: stop.id, holdMinutes: GANTRY_HOLD_MINUTES, metadata: { gantry: gantry.metadata?.serialNumber } },
    offer: {
      signalKey: String(gantry.signal_key ?? gantry.metadata?.signalKey),
      payload: {
        needId: stop.id,
        serialNumber: facets.serialNumber,
        machineId: facets.machineId,
        position: stop.position,
        kind: facets.kind,
        move: facets.move ?? null,
        carrierId: facets.carrierId ?? null,
        unitId: facets.unitId ?? null,
        line: facets.line ?? null,
        printJobId: facets.printJobId ?? null,
      },
    },
    assignee: fleetAccountOf(gantry),
  });
  return (result as { data?: { bound?: boolean } }).data?.bound === true;
}
