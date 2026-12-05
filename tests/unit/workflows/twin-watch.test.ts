import { Machines } from '@hotmeshio/long-tail';
import { describe, expect, it } from 'vitest';

import { PRINTER_STATE, STATION_STATE } from '../../../src/modules/constants';
import { PRINTER_WATCH, STATION_WATCH, nextPrinterState, nextStationState } from '../../../src/workflows/twin-watch';

const { IDLING, RESERVED, PRINTING, UNLOADING, UNPLATED, SERVICING, OFFLINE } = PRINTER_STATE;

describe('what the twins watch', () => {
  it('is a well-formed watch in every state', () => {
    for (const spec of [...Object.values(PRINTER_WATCH), ...Object.values(STATION_WATCH)]) expect(Machines.watchShapeRefusal(spec)).toBeNull();
  });

  it('keeps a printer\'s progress while it prints, and waits on others while it unloads', () => {
    expect(PRINTER_WATCH[PRINTING].take?.progress).toMatchObject({ step: 25 });
    expect(PRINTER_WATCH[UNLOADING].until).toEqual({ is: { presence: 'offline' } });
    expect(PRINTER_WATCH[UNLOADING].take).toBeUndefined();
  });
});

describe('a printer\'s next state', () => {
  it('prints when a print begins and unloads when it is done', () => {
    expect(nextPrinterState(IDLING, IDLING, { matched: 'on:started' })).toEqual({ state: PRINTING, resume: PRINTING });
    expect(nextPrinterState(PRINTING, PRINTING, { matched: 'on:arrived' })).toEqual({ state: UNLOADING, resume: UNLOADING });
  });

  it('is reserved when an order takes it, prints when the job starts, and idles again when the job never comes', () => {
    expect(nextPrinterState(IDLING, IDLING, { payload: { reserved: 'A-1' } })).toEqual({ state: RESERVED, resume: RESERVED });
    expect(nextPrinterState(RESERVED, RESERVED, { matched: 'on:started' })).toEqual({ state: PRINTING, resume: PRINTING });
    expect(nextPrinterState(RESERVED, RESERVED, { matched: 'after:5m' })).toEqual({ state: IDLING, resume: IDLING });
    expect(nextPrinterState(RESERVED, RESERVED, { matched: 'is:alarm=raised' })).toEqual({ state: SERVICING, resume: RESERVED });
  });

  it('needs a plate once someone says the gantry took the last one, and waits otherwise', () => {
    expect(nextPrinterState(UNLOADING, UNLOADING, { payload: { unloaded: true } })).toEqual({ state: UNPLATED, resume: UNPLATED });
    expect(nextPrinterState(UNLOADING, UNLOADING, { payload: {} })).toEqual({ state: UNLOADING, resume: UNLOADING });
  });

  it('services an alarm and comes back offline or online to what it was doing', () => {
    expect(nextPrinterState(PRINTING, PRINTING, { matched: 'is:alarm=raised' })).toEqual({ state: SERVICING, resume: PRINTING });
    expect(nextPrinterState(SERVICING, PRINTING, { matched: 'is:alarm=none' })).toEqual({ state: PRINTING, resume: PRINTING });
    expect(nextPrinterState(UNLOADING, UNLOADING, { matched: 'is:presence=offline' })).toEqual({ state: OFFLINE, resume: UNLOADING });
    expect(nextPrinterState(OFFLINE, UNLOADING, { matched: 'is:presence=online' })).toEqual({ state: UNLOADING, resume: UNLOADING });
  });

  it('opens a fresh idling escalation each day it stays idle', () => {
    expect(nextPrinterState(IDLING, IDLING, { matched: 'after:1d' })).toEqual({ state: IDLING, resume: IDLING });
  });
});

describe('a station\'s next state', () => {
  it('works when a job starts and idles when it ends', () => {
    expect(nextStationState(STATION_STATE.IDLING, STATION_STATE.IDLING, { matched: 'on:started' })).toEqual({ state: STATION_STATE.WORKING, resume: STATION_STATE.WORKING });
    expect(nextStationState(STATION_STATE.WORKING, STATION_STATE.WORKING, { matched: 'on:finished' })).toEqual({ state: STATION_STATE.IDLING, resume: STATION_STATE.IDLING });
  });

  it('services an alarm and resumes', () => {
    expect(nextStationState(STATION_STATE.WORKING, STATION_STATE.WORKING, { matched: 'is:alarm=raised' })).toEqual({ state: STATION_STATE.SERVICING, resume: STATION_STATE.WORKING });
    expect(nextStationState(STATION_STATE.SERVICING, STATION_STATE.WORKING, { matched: 'is:alarm=none' })).toEqual({ state: STATION_STATE.WORKING, resume: STATION_STATE.WORKING });
  });
});
