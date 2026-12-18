import { describe, expect, it } from 'vitest';

import { STATION_COMMANDS } from '../../../../src/fleets/station/commands';
import { MESSAGE, PROCESSING_MODE } from '../../../../src/fleets/spec';

describe('STATION_COMMANDS', () => {
  const [job] = STATION_COMMANDS.own;

  it('declares the job that answers a scan and the answer to a glue load, and no controls', () => {
    expect(STATION_COMMANDS.own.map(({ op }) => op)).toEqual([MESSAGE.PROCESS_JOB_CREATE, MESSAGE.INPUT_MATERIAL_RECEIVED_ACK]);
    expect(STATION_COMMANDS.own[1].required).toEqual(['responding_to_uuid', 'carrier_id', 'location_id', 'result']);
    expect(STATION_COMMANDS.controls).toEqual([]);
  });

  it('asks for the job as the spec names it', () => {
    expect(job.required).toEqual(['process_job_id', 'process_type', 'processing_mode', 'recipe', 'units']);
  });

  it('offers PROCESS, BYPASS and REJECT, PROCESS unless told otherwise', () => {
    expect(job.args?.processing_mode).toMatchObject({ enum: [PROCESSING_MODE.PROCESS, PROCESSING_MODE.BYPASS, PROCESSING_MODE.REJECT], default: PROCESSING_MODE.PROCESS });
  });
});
