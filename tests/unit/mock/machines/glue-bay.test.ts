import { afterEach, describe, expect, it, vi } from 'vitest';

import { MESSAGE } from '../../../../src/fleets/spec/protocol';
import { GlueBay } from '../../../../mock/machines/glue-bay';

const ack = (linerId: string, result: string, validUntil: string | null = null) =>
  ({ message_name: MESSAGE.INPUT_MATERIAL_RECEIVED_ACK, carrier_id: linerId, location_id: 'G1', result, valid_until: validUntil });

afterEach(() => vi.useRealTimers());

describe('GlueBay', () => {
  it('scans its liner into its bay and dispenses only once the site accepts it, until the batch runs out', async () => {
    const send = vi.fn(async () => 'load-1');
    const bay = new GlueBay('G1', 'LINER-mount-01', send);
    await bay.load();
    expect(send).toHaveBeenCalledWith(MESSAGE.INPUT_MATERIAL_RECEIVED, 'LINER-mount-01', expect.objectContaining({ location_id: 'G1', scan_data: 'LINER-mount-01', material_rejected: null }));
    expect(bay.approved).toBe(false);
    expect(bay.answer(ack('L-OTHER', 'ACCEPTED', '2099-01-01T00:00:00.000Z'))).toBe(false);
    expect(bay.answer(ack('LINER-mount-01', 'ACCEPTED', '2099-01-01T00:00:00.000Z'))).toBe(true);
    expect(bay.approved).toBe(true);
    bay.answer(ack('LINER-mount-01', 'ACCEPTED', '2000-01-01T00:00:00.000Z'));
    expect(bay.approved).toBe(false);
    bay.stop();
  });

  it('scans the liner again when the site turns it away or never answers', async () => {
    vi.useFakeTimers();
    const send = vi.fn(async () => 'load-1');
    const bay = new GlueBay('G1', 'L17', send, 1000);
    await bay.load();
    bay.answer(ack('L17', 'REJECTED'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(send).toHaveBeenCalledTimes(2);
    bay.stop();
  });
});
