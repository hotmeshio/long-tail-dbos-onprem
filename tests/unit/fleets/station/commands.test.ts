import { describe, expect, it } from 'vitest';

import { STATION_COMMANDS } from '../../../../src/fleets/station/commands';
import { MESSAGE, PROCESSING_MODE } from '../../../../src/fleets/station/spec';

describe('STATION_COMMANDS', () => {
  const [job] = STATION_COMMANDS.own;

  it('declares only the job that answers a scan, and no controls', () => {
    expect(STATION_COMMANDS.own.map(({ op }) => op)).toEqual([MESSAGE.PROCESS_JOB_CREATE]);
    expect(STATION_COMMANDS.controls).toEqual([]);
  });

  it('asks for the job as the spec names it', () => {
    expect(job.required).toEqual(['process_job_id', 'process_type', 'processing_mode', 'recipe', 'units']);
  });

  it('offers PROCESS and BYPASS, PROCESS unless told otherwise', () => {
    expect(job.args?.processing_mode).toMatchObject({ enum: [PROCESSING_MODE.PROCESS, PROCESSING_MODE.BYPASS], default: PROCESSING_MODE.PROCESS });
  });
});
