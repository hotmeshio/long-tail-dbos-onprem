import { beforeEach, describe, expect, it, vi } from 'vitest';

const plates = vi.hoisted(() => ({ answerPlate: vi.fn(), closePlateInPlace: vi.fn() }));
vi.mock('../../../src/activities/escalations/plates', () => plates);

import { plateHandlers } from '../../../src/handlers/plates';
import { MESSAGE } from '../../../src/fleets/spec/protocol';
import { FLEET, HANDLER } from '../../../src/modules/constants';

const input = {
  kind: 'request' as const, siteId: 'site-1', lineId: FLEET.TRIMMER, machineId: 'trim-01', ref: 'scan-1',
  event: { carrier_id: 'PL-7' }, signal: new AbortController().signal,
};
const stationMessage = { siteId: 'site-1', lineId: FLEET.TRIMMER, machineId: 'trim-01', ref: 'scan-1', event: { carrier_id: 'PL-7' } };

beforeEach(() => {
  plates.answerPlate.mockReset();
  plates.closePlateInPlace.mockReset();
});

describe('plateIn handler', () => {
  it('answers with the job as process_job_create', async () => {
    plates.answerPlate.mockResolvedValue({ job: { process_job_id: 'pj-1' } });
    expect(await plateHandlers[HANDLER.PLATE_IN](input)).toEqual({ answer: { args: { process_job_id: 'pj-1' }, op: MESSAGE.PROCESS_JOB_CREATE } });
    expect(plates.answerPlate).toHaveBeenCalledWith(stationMessage);
  });

  it('parks with the reason when there is no job yet', async () => {
    plates.answerPlate.mockResolvedValue({ park: 'the carrier has no need at this station yet' });
    expect(await plateHandlers[HANDLER.PLATE_IN](input)).toEqual({ park: true, reason: 'the carrier has no need at this station yet' });
  });
});

describe('plateOut handler', () => {
  const notice = { ...input, kind: 'notice' as const, noticeKind: MESSAGE.PRODUCT_EXIT };

  it('records a report kept in place', async () => {
    plates.closePlateInPlace.mockResolvedValue(true);
    expect(await plateHandlers[HANDLER.PLATE_OUT](notice)).toEqual({ recorded: true });
    expect(plates.closePlateInPlace).toHaveBeenCalledWith(stationMessage);
  });

  it('parks a report that comes before the one it follows', async () => {
    plates.closePlateInPlace.mockResolvedValue(false);
    expect(await plateHandlers[HANDLER.PLATE_OUT](notice)).toMatchObject({ park: true });
  });
});
