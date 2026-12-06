import { FLEET, STATION_STATUS } from '../modules/constants';

/** A station's message, as the gateway hands it to a workflow. A message a person sends carries no row and no site. */
export interface StationMessage {
  rowId?: string;
  siteId?: string;
  lineId: string;
  machineId: string;
  ref?: string;
  event: Record<string, unknown>;
}

export const PLATE_OUTCOMES = [STATION_STATUS.PASS, STATION_STATUS.FAIL, STATION_STATUS.REJECTED] as const;
export type PlateOutcome = (typeof PLATE_OUTCOMES)[number];

/** What a person says about a plate at a station. Empty reads as absent. */
export interface PlateRequest {
  machineId: string;
  plateSerial: string;
  outcome?: PlateOutcome | '';
  failReason?: string;
}

/** The station message for what arrived: the gateway's own, or one built from a person's request. */
export function stationMessageOf(input: StationMessage | PlateRequest): StationMessage {
  if ('event' in input) return input;
  const { machineId, plateSerial, outcome, failReason } = input;
  if (!machineId) throw new Error('a plate needs the station it is at');
  if (!plateSerial) throw new Error(`a plate at ${machineId} needs its serial`);
  return {
    lineId: FLEET.STATIONS,
    machineId,
    event: {
      carrier_id: plateSerial,
      ...(outcome ? { outcome } : {}),
      ...(failReason ? { fail_reason_code: failReason } : {}),
    },
  };
}
