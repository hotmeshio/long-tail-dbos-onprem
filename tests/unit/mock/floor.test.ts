import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Floor } from '../../../mock/floor';
import { LOG_EVENTS, PROCESS } from '../../../src/modules/constants';
import { spyOnLog } from '../../helpers/log-spy';

let floor: Floor;
let logged: ReturnType<typeof spyOnLog>;
let arrivals: string[];

const join = (process: string) => floor.join(process, (carrierId) => arrivals.push(`${process}:${carrierId}`));

beforeEach(() => {
  logged = spyOnLog();
  floor = new Floor();
  arrivals = [];
});

afterEach(() => vi.restoreAllMocks());

describe('Floor', () => {
  it('sends a plate that enters to the edger', () => {
    [PROCESS.INSPECTING, PROCESS.EDGING, PROCESS.MOUNTING].forEach(join);
    floor.enter('PL-1');
    expect(arrivals).toEqual(['edging:PL-1']);
    expect(logged.contexts(LOG_EVENTS.CONVEYOR_MOVED)).toEqual([{ carrierId: 'PL-1', from: null, to: PROCESS.EDGING }]);
  });

  it('passes a plate from each station to the next', () => {
    [PROCESS.EDGING, PROCESS.MOUNTING, PROCESS.INSPECTING].forEach(join);
    floor.pass('PL-1', PROCESS.EDGING);
    floor.pass('PL-1', PROCESS.MOUNTING);
    expect(arrivals).toEqual(['mounting:PL-1', 'inspecting:PL-1']);
  });

  it('passes a plate off the line after the inspector', () => {
    [PROCESS.EDGING, PROCESS.MOUNTING, PROCESS.INSPECTING].forEach(join);
    floor.pass('PL-1', PROCESS.INSPECTING);
    expect(arrivals).toEqual([]);
    expect(logged.contexts(LOG_EVENTS.CONVEYOR_MOVED)).toEqual([{ carrierId: 'PL-1', from: PROCESS.INSPECTING, to: null }]);
  });

  it('drops a plate bound for a station that never joined', () => {
    join(PROCESS.MOUNTING);
    floor.enter('PL-1');
    expect(arrivals).toEqual([]);
    expect(logged.contexts(LOG_EVENTS.CONVEYOR_MOVED)).toEqual([{ carrierId: 'PL-1', from: null, to: null }]);
  });
  it('takes its travel time to bring a plate to a station', () => {
    vi.useFakeTimers();
    try {
      floor = new Floor(6000);
      [PROCESS.EDGING, PROCESS.MOUNTING].forEach(join);
      floor.enter('PL-1');
      expect(logged.contexts(LOG_EVENTS.CONVEYOR_MOVED)).toEqual([{ carrierId: 'PL-1', from: null, to: PROCESS.EDGING }]);
      vi.advanceTimersByTime(5999);
      expect(arrivals).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(arrivals).toEqual(['edging:PL-1']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('names the station a carrier meets next, and none after the last', () => {
    floor.join(PROCESS.EDGING, () => undefined, 'edge-01');
    floor.join(PROCESS.MOUNTING, () => undefined, 'mount-01');
    expect(floor.nextStation(PROCESS.EDGING)).toBe('mount-01');
    expect(floor.nextStation(PROCESS.MOUNTING)).toBeNull();
    expect(floor.nextStation(PROCESS.INSPECTING)).toBeNull();
  });

  it('sets a carrier taken off the line back on the conveyor upstream after the bench time', () => {
    vi.useFakeTimers();
    try {
      floor = new Floor(0, 15_000);
      [PROCESS.EDGING, PROCESS.MOUNTING, PROCESS.INSPECTING].forEach(join);
      floor.setAside('PL-1');
      vi.advanceTimersByTime(14_999);
      expect(arrivals).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(arrivals).toEqual(['edging:PL-1']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('sends a carrier bypassed past the last station to the bench, and one that passed it off the line', () => {
    vi.useFakeTimers();
    try {
      [PROCESS.EDGING, PROCESS.MOUNTING, PROCESS.INSPECTING].forEach(join);
      floor.pass('PL-1', PROCESS.INSPECTING, true);
      floor.pass('PL-2', PROCESS.INSPECTING);
      vi.advanceTimersByTime(0);
      expect(arrivals).toEqual(['edging:PL-1']);
    } finally {
      vi.useRealTimers();
    }
  });
});
