import { describe, expect, it } from 'vitest';

import { PLATE_OUTCOME, stationMessageOf, type StationMessage } from '../../../src/floor/plate-request';
import { FLEET } from '../../../src/modules/constants';

describe('stationMessageOf', () => {
  it('returns a gateway message as it arrived', () => {
    const message: StationMessage = { rowId: 'row-1', siteId: 'site-1', lineId: FLEET.STATION, machineId: 'edge-01', ref: 'r1', event: { carrier_id: 'PLT-1' } };
    expect(stationMessageOf(message)).toBe(message);
  });

  it('builds the message for a plate a person admits', () => {
    expect(stationMessageOf({ machineId: 'edge-01', carrierId: 'PLT-1' })).toEqual({
      lineId: FLEET.STATION, machineId: 'edge-01', event: { carrier_id: 'PLT-1' },
    });
  });

  it('carries the outcome and the fail reason', () => {
    const failed = stationMessageOf({ machineId: 'edge-01', carrierId: 'PLT-1', outcome: PLATE_OUTCOME.FAIL, failReason: 'CHIPPED' });
    expect(failed.event).toEqual({ carrier_id: 'PLT-1', outcome: PLATE_OUTCOME.FAIL, fail_reason_code: 'CHIPPED' });
  });

  it('reads empty text as absent', () => {
    const passed = stationMessageOf({ machineId: 'edge-01', carrierId: 'PLT-1', outcome: '', failReason: '' });
    expect(passed.event).toEqual({ carrier_id: 'PLT-1' });
  });

  it('throws with no station or no plate', () => {
    expect(() => stationMessageOf({ machineId: '', carrierId: 'PLT-1' })).toThrow('needs the station');
    expect(() => stationMessageOf({ machineId: 'edge-01', carrierId: '' })).toThrow('needs its carrier id');
  });
});
