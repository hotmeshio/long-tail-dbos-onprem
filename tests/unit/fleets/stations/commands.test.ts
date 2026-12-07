import { describe, expect, it } from 'vitest';

import { STATION_COMMANDS } from '../../../../src/fleets/stations/commands';
import { NO_OPEN_NEED, STATION_MESSAGE, STATION_STATUS } from '../../../../src/modules/constants';

describe('STATION_COMMANDS', () => {
  const [call, job] = STATION_COMMANDS.own;

  it('declares the call for a plate and the job that answers a scan, and no controls', () => {
    expect(STATION_COMMANDS.own.map(({ op }) => op)).toEqual([STATION_MESSAGE.ENTRY_CALL, STATION_MESSAGE.JOB_CREATE]);
    expect(STATION_COMMANDS.controls).toEqual([]);
  });

  it('asks an entry call for the plate', () => {
    expect(call.required).toEqual(['carrier_id']);
  });

  it('answers a scan as accepted unless told otherwise', () => {
    expect(job.args?.status).toMatchObject({ enum: [STATION_STATUS.ACCEPTED, STATION_STATUS.REJECTED], default: STATION_STATUS.ACCEPTED });
  });

  it('seeds the job form with one order on one plate at one station', () => {
    const example = (name: string) => (job.args?.[name].examples as string[])[0];
    expect(example('orderId')).toBe('A-1042');
    expect(example('process_job_id')).toBe(`${example('orderId')}-${example('process_type')}`);
    expect(example('reason')).toBe(NO_OPEN_NEED);
  });
});
