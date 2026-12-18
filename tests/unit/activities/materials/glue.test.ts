import { beforeEach, describe, expect, it, vi } from 'vitest';

const knowledge = vi.hoisted(() => ({ getEntry: vi.fn(), storeEntry: vi.fn(), setField: vi.fn(), removeField: vi.fn() }));
const escalations = vi.hoisted(() => ({ accumulate: vi.fn() }));
const machines = vi.hoisted(() => ({ answerItem: (args: Record<string, unknown>, op?: string) => ({ itemKey: 'answer', payload: { args, op } }) }));
vi.mock('@hotmeshio/long-tail', () => ({ KnowledgeApi: knowledge, Machines: machines, createClient: () => ({ escalations }) }));
vi.mock('../../../../src/config/workflow-bot', () => ({ workflowBotId: async () => 'bot' }));

import {
  answerMaterial, answerMaterialRow, linerOf, loadedLots, materialAnswer, registerLiner, removeMaterial, type Liner,
} from '../../../../src/activities/materials/glue';
import { MESSAGE } from '../../../../src/fleets/spec/protocol';
import { GLUE } from '../../../../src/modules/constants';

const NOW = new Date('2026-12-17T16:00:00.000Z');
const LINER: Liner = {
  linerId: 'L17', materialId: 'GLUE', lotNumber: 'B4', quantity: 1500, unitOfMeasure: 'g',
  validUntil: '2026-12-18T16:00:00.000Z', components: ['A-11', 'B-22'], registeredAt: NOW.toISOString(),
};
const LOAD = { message_id: 'load-1', carrier_id: 'L17', location_id: 'G1' };
const message = (event: Record<string, unknown> = LOAD) => ({ siteId: 'site-1', lineId: 'mounter', machineId: 'mount-01', ref: 'load-1', event });

beforeEach(() => {
  for (const fn of [...Object.values(knowledge), escalations.accumulate]) fn.mockReset();
  knowledge.getEntry.mockResolvedValue({ status: 200, data: { data: LINER } });
  knowledge.setField.mockResolvedValue({ status: 200 });
  knowledge.storeEntry.mockResolvedValue({ status: 200 });
  escalations.accumulate.mockResolvedValue({ status: 200 });
});

describe('linerOf', () => {
  it('keeps the batch and parts, and gives mixed glue its pot life when the prep station names no expiry', () => {
    expect(linerOf({ linerId: 'L17', lotNumber: 'B4', mixedAt: '2026-12-17T10:00:00.000Z', components: ['A-11'] }, NOW)).toEqual({
      linerId: 'L17', materialId: GLUE.MATERIAL, lotNumber: 'B4', quantity: null, unitOfMeasure: GLUE.UNIT,
      validUntil: '2026-12-18T10:00:00.000Z', components: ['A-11'], registeredAt: NOW.toISOString(),
    });
    expect(linerOf({ linerId: 'L17', lotNumber: 'B4', validUntil: '2026-12-17T20:00:00.000Z' }, NOW).validUntil).toBe('2026-12-17T20:00:00.000Z');
  });

  it('refuses a liner it cannot name, a batch it cannot name, or a time it cannot read', () => {
    expect(() => linerOf({ linerId: '', lotNumber: 'B4' })).toThrow('a liner needs its id');
    expect(() => linerOf({ linerId: 'L17', lotNumber: '' })).toThrow('liner L17 needs its glue batch');
    expect(() => linerOf({ linerId: 'L17', lotNumber: 'B4', mixedAt: 'noon' })).toThrow('mixedAt must be a date and time, got "noon"');
  });
});

describe('materialAnswer', () => {
  it('accepts a registered liner that is still good, with its batch and expiry', () => {
    expect(materialAnswer(LOAD, LINER, NOW)).toEqual({
      responding_to_uuid: 'load-1', carrier_id: 'L17', location_id: 'G1', result: 'ACCEPTED', reason_code: null,
      material_id: 'GLUE', lot_number: 'B4', quantity: 1500, unit_of_measure: 'g', valid_until: LINER.validUntil,
    });
  });

  it('turns away a liner no one registered, and one past its time', () => {
    expect(materialAnswer(LOAD, null, NOW)).toMatchObject({ result: 'REJECTED', reason_code: 'NOT_REGISTERED', lot_number: null });
    expect(materialAnswer(LOAD, LINER, new Date('2026-12-18T16:00:00.000Z'))).toMatchObject({ result: 'REJECTED', reason_code: 'EXPIRED', lot_number: 'B4' });
  });
});

describe('a station loading glue', () => {
  it('keeps an accepted liner as loaded in its bay, and nothing for a refused one', async () => {
    expect(await answerMaterial(message(), NOW)).toMatchObject({ result: 'ACCEPTED' });
    expect(knowledge.getEntry).toHaveBeenCalledWith({ domain: GLUE.LINERS, key: 'L17' });
    expect(knowledge.setField).toHaveBeenCalledWith({
      domain: GLUE.BAYS, key: 'mount-01', path: 'bays.G1',
      value: { linerId: 'L17', materialId: 'GLUE', lotNumber: 'B4', validUntil: LINER.validUntil, loadedAt: NOW.toISOString() },
    });
    knowledge.setField.mockClear();
    knowledge.getEntry.mockResolvedValue({ status: 200, data: null });
    expect(await answerMaterial(message(), NOW)).toMatchObject({ result: 'REJECTED', reason_code: 'NOT_REGISTERED' });
    expect(knowledge.setField).not.toHaveBeenCalled();
  });

  it('answers a parked load on its row, so the gateway sends the answer', async () => {
    await answerMaterialRow({ ...message(), rowId: 'row-1' });
    expect(escalations.accumulate).toHaveBeenCalledWith(expect.objectContaining({ id: 'row-1', payload: expect.objectContaining({ op: MESSAGE.INPUT_MATERIAL_RECEIVED_ACK }) }));
  });

  it('throws when the registrations cannot be read, so the load parks rather than being turned away', async () => {
    knowledge.getEntry.mockResolvedValue({ status: 500, error: 'down' });
    await expect(answerMaterial(message())).rejects.toThrow('read glue-liners/L17: down');
  });

  it('clears a bay a liner left, and lists the lots loaded bay by bay', async () => {
    knowledge.removeField.mockResolvedValue({ status: 404 });
    expect(await removeMaterial(message())).toEqual({ removed: false });
    expect(knowledge.removeField).toHaveBeenCalledWith({ domain: GLUE.BAYS, key: 'mount-01', path: 'bays.G1' });
    knowledge.getEntry.mockResolvedValue({ status: 200, data: { data: { bays: { G1: { linerId: 'L17', lotNumber: 'B4' } } } } });
    expect(await loadedLots('mount-01')).toEqual([{ bay: 'G1', linerId: 'L17', lotNumber: 'B4' }]);
  });
});

describe('registerLiner', () => {
  it('stores the liner under its id, replacing an earlier registration', async () => {
    const liner = await registerLiner({ linerId: 'L17', lotNumber: 'B4' });
    expect(knowledge.storeEntry).toHaveBeenCalledWith({ domain: GLUE.LINERS, key: 'L17', data: liner, replace: true });
  });
});
