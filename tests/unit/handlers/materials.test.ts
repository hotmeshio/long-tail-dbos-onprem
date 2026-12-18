import { beforeEach, describe, expect, it, vi } from 'vitest';

const glue = vi.hoisted(() => ({ answerMaterial: vi.fn(), removeMaterial: vi.fn() }));
vi.mock('../../../src/activities/materials/glue', () => glue);
vi.mock('../../../src/activities/escalations/plates', () => ({ answerPlate: vi.fn(), closePlateInPlace: vi.fn() }));

import { materialHandlers } from '../../../src/handlers/materials';
import { MESSAGE } from '../../../src/fleets/spec/protocol';
import { FLEET, HANDLER } from '../../../src/modules/constants';

const input = {
  kind: 'request' as const, siteId: 'site-1', lineId: FLEET.MOUNTER, machineId: 'mount-01', ref: 'load-1',
  event: { carrier_id: 'L17', location_id: 'G1' }, signal: new AbortController().signal,
};

beforeEach(() => {
  glue.answerMaterial.mockReset();
  glue.removeMaterial.mockReset();
});

describe('materialHandlers', () => {
  it('answers a liner scanned into a bay as input_material_received_ack', async () => {
    glue.answerMaterial.mockResolvedValue({ result: 'ACCEPTED' });
    expect(await materialHandlers[HANDLER.MATERIAL_IN](input)).toEqual({ answer: { args: { result: 'ACCEPTED' }, op: MESSAGE.INPUT_MATERIAL_RECEIVED_ACK } });
    expect(glue.answerMaterial).toHaveBeenCalledWith(expect.objectContaining({ machineId: 'mount-01', ref: 'load-1', event: input.event }));
  });

  it('clears the bay a liner was taken out of', async () => {
    glue.removeMaterial.mockResolvedValue({ removed: true });
    expect(await materialHandlers[HANDLER.MATERIAL_OUT](input)).toEqual({ recorded: true });
  });
});
