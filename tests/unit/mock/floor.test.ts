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
    floor.join(PROCESS.COVERING, 'cover-01');
    floor.join(PROCESS.TRIMMING, 'trim-01');
    expect(floor.firstStation()).toBe('cover-01');
    expect(floor.nextStation(PROCESS.COVERING)).toBe('trim-01');
    expect(floor.nextStation(PROCESS.TRIMMING)).toBeNull();
  });

  it('names no first station before the coverer joins', () => {
    expect(floor.firstStation()).toBeNull();
  });

  it('logs a plate set on the conveyor, passed on, and taken off the line', () => {
    floor.enter('PL-1');
    floor.leave('PL-1', PROCESS.COVERING);
    floor.leave('PL-1', PROCESS.TRIMMING, false);
    expect(logged.contexts(LOG_EVENTS.CONVEYOR_MOVED)).toEqual([
      { carrierId: 'PL-1', from: null, to: 'conveyor' },
      { carrierId: 'PL-1', from: PROCESS.COVERING, to: 'conveyor' },
      { carrierId: 'PL-1', from: PROCESS.TRIMMING, to: null },
    ]);
  });
});
