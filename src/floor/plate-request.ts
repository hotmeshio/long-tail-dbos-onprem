import { ACK_RESULT, PROCESS_OUTCOME } from '../fleets/spec/protocol';

/** A station's message, as the gateway hands it to a workflow. A message a person sends carries no row and no site. */
export interface StationMessage {
  rowId?: string;
  siteId?: string;
  lineId: string;
  machineId: string;
  ref?: string;
  event: Record<string, unknown>;
}

/** What a person says of a carrier at a station: passed, failed, or turned away. */
export const PLATE_OUTCOME = { PASS: PROCESS_OUTCOME.PASS, FAIL: PROCESS_OUTCOME.FAIL, REJECTED: ACK_RESULT.REJECTED } as const;
export const PLATE_OUTCOMES = [PLATE_OUTCOME.PASS, PLATE_OUTCOME.FAIL, PLATE_OUTCOME.REJECTED] as const;
export type PlateOutcome = (typeof PLATE_OUTCOMES)[number];

/** What a person says about a plate at a station. Empty reads as absent. */
export interface PlateRequest {
  machineId: string;
  carrierId: string;
  outcome?: PlateOutcome | '';
  failReason?: string;
}

/** The station message for what arrived: the gateway's own, or one built from a person's request. */
export function stationMessageOf(input: StationMessage | PlateRequest): StationMessage {
  if ('event' in input) return input;
  const { machineId, carrierId, outcome, failReason } = input;
  if (!machineId) throw new Error('a plate needs the station it is at');
  if (!carrierId) throw new Error(`a plate at ${machineId} needs its carrier id`);
  return {
    // A person names the station, not its fleet: the station's own record says which fleet it is in.
    lineId: '',
    machineId,
    event: {
      carrier_id: carrierId,
      ...(outcome ? { outcome } : {}),
      ...(failReason ? { fail_reason_code: failReason } : {}),
    },
  };
}
