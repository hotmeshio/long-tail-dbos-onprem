/**
 * What the site's twins listen for, by the state their machine is in. Each
 * state is one watch; the gateway listens, and the twin wakes only when the
 * state changes. Printers have a twin of their own; the gantry, the gluers and
 * the trimmers share the station twin.
 */

import { Machines } from '@hotmeshio/long-tail';

import { PRINTER_STATE, STATION_STATE, type PrinterState, type StationState } from '../modules/constants';

type WatchSpec = Machines.WatchSpec;

const { STARTED, PROGRESS, ARRIVED, FINISHED, RELEASED, WITHDRAWN, TRANSFER_FAILED } = Machines.JOB_EVENT;

const OFFLINE = { is: { presence: 'offline' as const } };
const ALARM = { is: { alarm: 'raised' as const } };
const ALARM_ITEM = { key: 'alarm:{alarmId}:{state}:{raisedAt}', keep: ['code', 'level', 'text', 'state'] };
const PRESENCE_ITEM = { key: 'presence:{state}:{at}' };

const PRINT_DONE = [ARRIVED, FINISHED, WITHDRAWN, TRANSFER_FAILED];
/** A reservation whose job never starts lapses, and the printer takes work again. */
const RESERVATION_HOLDS = '5m';
const JOB_DONE = [FINISHED, RELEASED, WITHDRAWN];

export const PRINTER_WATCH: Record<Exclude<PrinterState, 'unplated'>, WatchSpec> = {
  [PRINTER_STATE.IDLING]: {
    take: { started: { key: 'started:{jobId}', keep: ['jobId', 'orderRef', 'carrierId'] } },
    until: { any: [{ on: STARTED }, { is: { lastEvent: [STARTED, PROGRESS] } }, ALARM, OFFLINE, { after: '1d' }] },
  },
  [PRINTER_STATE.RESERVED]: {
    take: { started: { key: 'started:{jobId}', keep: ['jobId', 'orderRef', 'carrierId'] } },
    until: { any: [{ on: STARTED }, { is: { lastEvent: [STARTED, PROGRESS] } }, ALARM, OFFLINE, { after: RESERVATION_HOLDS }] },
  },
  [PRINTER_STATE.PRINTING]: {
    take: {
      progress: { key: 'progress:{jobId}:{step}', step: 25, keep: ['jobId', 'percent'] },
      arrived: { key: 'arrived:{jobId}', keep: ['jobId', 'orderRef', 'carrierId'] },
      alarm: ALARM_ITEM,
    },
    aggregate: { percent: { from: 'progress.percent', reduce: 'latest' } },
    until: { any: [{ on: PRINT_DONE }, { is: { lastEvent: PRINT_DONE } }, ALARM, OFFLINE] },
  },
  [PRINTER_STATE.UNLOADING]: {
    take: { presence: PRESENCE_ITEM },
    until: OFFLINE,
  },
  [PRINTER_STATE.SERVICING]: {
    take: { alarm: ALARM_ITEM },
    until: { any: [{ is: { alarm: 'none' } }, OFFLINE] },
  },
  [PRINTER_STATE.OFFLINE]: {
    take: { presence: PRESENCE_ITEM },
    until: { is: { presence: 'online' } },
  },
};

export const STATION_WATCH: Record<StationState, WatchSpec> = {
  [STATION_STATE.IDLING]: {
    until: { any: [{ on: STARTED }, { is: { lastEvent: STARTED } }, ALARM, OFFLINE, { after: '1d' }] },
  },
  [STATION_STATE.WORKING]: {
    take: {
      started: { key: 'started:{jobId}', keep: ['jobId', 'orderRef', 'carrierId'] },
      finished: { key: 'finished:{jobId}', keep: ['jobId', 'result', 'durationMs'] },
      alarm: ALARM_ITEM,
    },
    aggregate: { jobs: { from: FINISHED, reduce: 'count' } },
    until: { any: [{ on: JOB_DONE }, { is: { lastEvent: JOB_DONE } }, ALARM, OFFLINE] },
  },
  [STATION_STATE.SERVICING]: {
    take: { alarm: ALARM_ITEM },
    until: { any: [{ is: { alarm: 'none' } }, OFFLINE] },
  },
  [STATION_STATE.OFFLINE]: {
    take: { presence: PRESENCE_ITEM },
    until: { is: { presence: 'online' } },
  },
};

/** What woke a watch, as the twin reads it. */
export interface Woke {
  matched?: string;
  /** What someone else ended the watch with, when they did: `{ reserved }` from an order, `{ unloaded }` once the gantry has the plate. */
  payload?: Record<string, unknown>;
}

const isOffline = (w: Woke) => w.matched === 'is:presence=offline';
const isAlarm = (w: Woke) => w.matched === 'is:alarm=raised';
const isTimed = (w: Woke) => !!w.matched?.startsWith('after:');

/** A printer's next state from the one it was watched in. `unplated` means it needs a plate before it can print. */
export function nextPrinterState(state: PrinterState, resume: PrinterState, woke: Woke): { state: PrinterState; resume: PrinterState } {
  const working = state === PRINTER_STATE.SERVICING || state === PRINTER_STATE.OFFLINE ? resume : state;
  if (isOffline(woke)) return { state: PRINTER_STATE.OFFLINE, resume: working };
  if (isAlarm(woke)) return { state: PRINTER_STATE.SERVICING, resume: working };
  if (state === PRINTER_STATE.SERVICING || state === PRINTER_STATE.OFFLINE) return { state: resume, resume };
  if (state === PRINTER_STATE.IDLING && typeof woke.payload?.reserved === 'string') return { state: PRINTER_STATE.RESERVED, resume: PRINTER_STATE.RESERVED };
  if (state === PRINTER_STATE.RESERVED && isTimed(woke)) return { state: PRINTER_STATE.IDLING, resume: PRINTER_STATE.IDLING };
  if (isTimed(woke)) return { state, resume: state };
  if (state === PRINTER_STATE.IDLING || state === PRINTER_STATE.RESERVED) return { state: PRINTER_STATE.PRINTING, resume: PRINTER_STATE.PRINTING };
  if (state === PRINTER_STATE.PRINTING) return { state: PRINTER_STATE.UNLOADING, resume: PRINTER_STATE.UNLOADING };
  if (state === PRINTER_STATE.UNLOADING && woke.payload?.unloaded === true) return { state: PRINTER_STATE.UNPLATED, resume: PRINTER_STATE.UNPLATED };
  return { state, resume: state };
}

/** A station's next state from the one it was watched in. */
export function nextStationState(state: StationState, resume: StationState, woke: Woke): { state: StationState; resume: StationState } {
  const working = state === STATION_STATE.SERVICING || state === STATION_STATE.OFFLINE ? resume : state;
  if (isOffline(woke)) return { state: STATION_STATE.OFFLINE, resume: working };
  if (isAlarm(woke)) return { state: STATION_STATE.SERVICING, resume: working };
  if (state === STATION_STATE.SERVICING || state === STATION_STATE.OFFLINE) return { state: resume, resume };
  if (isTimed(woke)) return { state, resume: state };
  if (state === STATION_STATE.IDLING) return { state: STATION_STATE.WORKING, resume: STATION_STATE.WORKING };
  return { state: STATION_STATE.IDLING, resume: STATION_STATE.IDLING };
}
