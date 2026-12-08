import { describe, expect, it } from 'vitest';

import { MACHINE_OFFLINE_GRACE, TRIGGER } from '../../../../src/modules/constants';
import { ALARM, ALARM_CLEARED, ALARM_ITEM, OFFLINE, ONLINE, PRESENCE_ITEM, RECONNECT, latestAlarm, wakeKind } from '../../../../src/workflows/twins/twin-watch';

describe('what a twin watches', () => {
  it('names presence and alarm conditions', () => {
    expect([OFFLINE, ONLINE]).toEqual([{ is: { presence: 'offline' } }, { is: { presence: 'online' } }]);
    expect([ALARM, ALARM_CLEARED]).toEqual([{ is: { alarm: 'raised' } }, { is: { alarm: 'none' } }]);
  });

  it('ends an offline wait when the machine is seen or the grace period runs out', () => {
    expect(RECONNECT).toEqual({ any: [ONLINE, { after: MACHINE_OFFLINE_GRACE }] });
    expect(MACHINE_OFFLINE_GRACE).toBe('1h');
  });

  it('keys an alarm by its id, state and time, and keeps what a person reads', () => {
    expect(ALARM_ITEM.key).toBe('alarm:{alarmId}:{state}:{raisedAt}');
    expect(ALARM_ITEM.keep).toEqual(['code', 'level', 'text', 'state']);
    expect(PRESENCE_ITEM.key).toBe('presence:{state}:{at}');
  });
});

describe('wakeKind', () => {
  it('reads a cancelled or refused watch as cancelled', () => {
    expect(wakeKind(null)).toBe('cancelled');
    expect(wakeKind({ refused: true, reason: 'machine removed', matched: 'is:alarm=raised' })).toBe('cancelled');
  });

  it('reads an expired watch as a timeout', () => {
    expect(wakeKind(false)).toBe('timeout');
    expect(wakeKind({ $trigger: TRIGGER.TIMEOUT, matched: 'is:presence=offline' })).toBe('timeout');
  });

  it('reads a person’s answer from the row form as an intercept, before a bind', () => {
    expect(wakeKind({ action: 'send-home' })).toBe('intercepted');
    expect(wakeKind({ action: 'pause', $trigger: TRIGGER.RESOLVE })).toBe('intercepted');
    expect(wakeKind(null)).toBe('cancelled');
  });

  it('reads a wake with no matched condition as a bind', () => {
    expect(wakeKind({})).toBe('bound');
    expect(wakeKind({ $trigger: TRIGGER.RESOLVE })).toBe('bound');
  });

  it('tells a cleared alarm from a raised one', () => {
    expect(wakeKind({ matched: 'is:alarm=none' })).toBe('cleared');
    expect(wakeKind({ matched: 'is:alarm=raised' })).toBe('alarm');
  });

  it('reads presence', () => {
    expect(wakeKind({ matched: 'is:presence=offline' })).toBe('offline');
    expect(wakeKind({ matched: 'is:presence=online' })).toBe('online');
  });

  it('reads a run-out duration as elapsed', () => {
    expect(wakeKind({ matched: 'after:1h' })).toBe('elapsed');
  });

  it('reads any other matched condition as other', () => {
    expect(wakeKind({ matched: 'on:arrived' })).toBe('other');
  });
});

describe('latestAlarm', () => {
  it('has no alarm when the watch kept nothing', () => {
    expect(latestAlarm({})).toEqual({});
    expect(latestAlarm({ $accumulated: [] })).toEqual({});
  });

  it('returns the newest alarm the watch kept', () => {
    const wake = { $accumulated: [{ kind: 'alarm', code: 'E-1', level: 'warn' }, { kind: 'alarm', code: 'E-2', level: 'fatal' }] };
    expect(latestAlarm(wake)).toEqual({ code: 'E-2', level: 'fatal' });
  });

  it('reads an alarm kept under a payload', () => {
    expect(latestAlarm({ $accumulated: [{ payload: { code: 'E-3', level: 'fatal' } }] })).toEqual({ code: 'E-3', level: 'fatal' });
  });

  it('passes over items that are no alarm', () => {
    const wake = { $accumulated: [{ code: 'E-1', level: 'warn' }, { kind: 'presence', state: 'offline' }] };
    expect(latestAlarm(wake)).toEqual({ code: 'E-1', level: 'warn' });
  });

  it('has no alarm among presence items alone', () => {
    expect(latestAlarm({ $accumulated: [{ kind: 'presence', state: 'online' }] })).toEqual({});
  });
});
