import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Floor } from '../../../mock/floor';
import { LOG_EVENTS, PROCESS } from '../../../src/modules/constants';
import { spyOnLog } from '../../helpers/log-spy';

let floor: Floor;
let logged: ReturnType<typeof spyOnLog>;

beforeEach(() => {
  logged = spyOnLog();
  floor = new Floor();
});

afterEach(() => vi.restoreAllMocks());

describe('Floor', () => {
  it('names the station downstream of each, and none after the last', () => {
    floor.join(PROCESS.MOUNTING, 'mount-01');
    floor.join(PROCESS.EDGING, 'edge-01');
    floor.join(PROCESS.INSPECTING, 'inspect-01');
    expect(floor.firstStation()).toBe('mount-01');
    expect(floor.nextStation(PROCESS.MOUNTING)).toBe('edge-01');
    expect(floor.nextStation(PROCESS.EDGING)).toBe('inspect-01');
    expect(floor.nextStation(PROCESS.INSPECTING)).toBeNull();
  });

  it('names no first station before the mounter joins', () => {
    expect(floor.firstStation()).toBeNull();
  });

  it('logs a plate set on the conveyor, passed on, and taken off the line', () => {
    floor.enter('PL-1');
    floor.leave('PL-1', PROCESS.MOUNTING);
    floor.leave('PL-1', PROCESS.EDGING, false);
    expect(logged.contexts(LOG_EVENTS.CONVEYOR_MOVED)).toEqual([
      { carrierId: 'PL-1', from: null, to: 'conveyor' },
      { carrierId: 'PL-1', from: PROCESS.MOUNTING, to: 'conveyor' },
      { carrierId: 'PL-1', from: PROCESS.EDGING, to: null },
    ]);
  });
});
