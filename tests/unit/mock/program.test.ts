import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Programs } from '../../../mock/program';
import { LOG_EVENTS } from '../../../src/modules/constants';
import { AREA, FAST_PACE, PRINTER_FAULT, trialTopic } from '../../../src/trials';
import { spyOnLog } from '../../helpers/log-spy';
import { striking, trialProgram } from '../../helpers/trial-program';

let logged: ReturnType<typeof spyOnLog>;
beforeEach(() => { logged = spyOnLog(); });
afterEach(() => vi.restoreAllMocks());

describe('Programs', () => {
  it('follows the trials on the broker: a program by topic, cleared by an empty message', async () => {
    const handlers: Array<(msg: { topic: string; payload: string }) => void> = [];
    const link = { connected: true, connect: vi.fn(async () => undefined), subscribe: vi.fn(async (_f: string, h: (msg: { topic: string; payload: string }) => void) => { handlers.push(h); }), publish: vi.fn(), disconnect: vi.fn() };
    const programs = new Programs('site-1');
    await programs.start(link as never);
    expect(link.subscribe).toHaveBeenCalledWith('sim/v1/site-1/trials/+', expect.any(Function));
    expect(link.connect).toHaveBeenCalledWith({ clientId: 'site-1-floor-programs', will: { topic: 'sim/v1/site-1/trial-programs/floor', payload: 'offline', retain: false } });
    handlers[0]({ topic: trialTopic('site-1', 'T-1'), payload: JSON.stringify(trialProgram()) });
    expect(programs.of('T-1-A-1')?.trialId).toBe('T-1');
    handlers[0]({ topic: trialTopic('site-1', 'T-1'), payload: '' });
    expect(programs.of('T-1-A-1')).toBeUndefined();
    handlers[0]({ topic: trialTopic('site-1', 'T-2'), payload: 'not json' });
    expect(logged.contexts(LOG_EVENTS.TRIAL_PROGRAM_TAKEN)).toHaveLength(1);
  });

  it('counts tries per key', () => {
    const programs = new Programs('site-1');
    expect([programs.next('printer', 'U-1'), programs.next('printer', 'U-1'), programs.next('printer', 'U-2')]).toEqual([1, 2, 1]);
  });

  it("answers a unit's fault and pace from its trial, and nothing for a unit no trial names", () => {
    const programs = new Programs('site-1');
    programs.take({ ...striking(AREA.PRINTER, PRINTER_FAULT.PAUSED), pace: FAST_PACE });
    expect(programs.strike(AREA.PRINTER, { unitId: 'T-1-A-1', attempt: 1 })).toBe(PRINTER_FAULT.PAUSED);
    expect(logged.contexts(LOG_EVENTS.TRIAL_FAULT_STRUCK)).toEqual([expect.objectContaining({ trialId: 'T-1', area: AREA.PRINTER, fault: PRINTER_FAULT.PAUSED })]);
    expect(programs.pace('T-1-A-1')).toEqual(FAST_PACE);
    expect(programs.strike(AREA.PRINTER, { unitId: 'X-1', attempt: 1 })).toBeNull();
    expect(programs.pace('X-1')).toBeUndefined();
    expect(programs.of(null)).toBeUndefined();
  });
});
