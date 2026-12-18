import { ALARM_LEVEL, MACHINE_OFFLINE_GRACE, TRIGGER } from '../../modules/constants';

export const OFFLINE = { is: { presence: 'offline' as const } };
export const ONLINE = { is: { presence: 'online' as const } };
export const ALARM = { is: { alarm: 'raised' as const } };
export const ALARM_CLEARED = { is: { alarm: 'none' as const } };
/**
 * A critical alarm raised: the machine has stopped and needs a person. Warning
 * and info alarms are only recorded; the machine keeps working and may never clear them.
 */
export const CRITICAL_ALARM = { on: 'alarm', when: { state: 'raised', level: ALARM_LEVEL.FATAL } };
/** An alarm of any level raised against one action. */
export const actionAlarm = (jobId: string) => ({ on: 'alarm', when: { state: 'raised', jobId } });
/** A machine that went offline is back, or its grace period has run out. */
export const RECONNECT = { any: [ONLINE, { after: process.env.MACHINE_OFFLINE_GRACE || MACHINE_OFFLINE_GRACE }] };
export const ALARM_ITEM = { key: 'alarm:{alarmId}:{state}:{raisedAt}', keep: ['code', 'level', 'text', 'state'] };
export const PRESENCE_ITEM = { key: 'presence:{state}:{at}' };

/** What a watch or an offer row woke its twin with. */
export interface WatchWake {
  matched?: string;
  /** Set when a person resolved the row from its embedded form. */
  action?: string;
  refused?: boolean;
  reason?: string;
  /** Set when the gateway withdrew the watch's job before the machine took it: the handoff's error code. */
  code?: string;
  $trigger?: string;
  $accumulated?: Array<{ payload?: Record<string, unknown> } & Record<string, unknown>>;
}

export type WakeKind = 'cancelled' | 'timeout' | 'intercepted' | 'alarm' | 'offline' | 'online' | 'elapsed' | 'cleared' | 'bound' | 'other';

const has = (matched: string | undefined, text: string) => Boolean(matched?.includes(text));

/**
 * Name what ended a watch. A wake with an `action` is a person's answer from
 * the row's form; one with no matched condition and no action is a broker's bind.
 */
export function wakeKind(wake: WatchWake | null | false): WakeKind {
  if (wake === null) return 'cancelled';
  if (wake === false || wake.$trigger === TRIGGER.TIMEOUT) return 'timeout';
  if (wake.refused) return 'cancelled';
  if (typeof wake.action === 'string' && wake.action) return 'intercepted';
  if (!wake.matched) return 'bound';
  if (has(wake.matched, 'alarm=none')) return 'cleared';
  if (has(wake.matched, 'alarm')) return 'alarm';
  if (has(wake.matched, 'presence=offline')) return 'offline';
  if (has(wake.matched, 'presence=online')) return 'online';
  if (has(wake.matched, 'after:')) return 'elapsed';
  return 'other';
}

/** The newest alarm the watch kept. */
export function latestAlarm(wake: WatchWake): { code?: string; level?: string } {
  const items = wake.$accumulated ?? [];
  for (let at = items.length - 1; at >= 0; at--) {
    const item = { ...items[at], ...(items[at].payload ?? {}) } as Record<string, unknown>;
    if (item.kind === 'alarm' || item.code !== undefined) return { code: item.code as string, level: item.level as string };
  }
  return {};
}
