import { describe, expect, it } from 'vitest';

import { PRINTER_STATE } from '../../../../../src/modules/constants';
import { nextPrinterState, type PrintJob, type PrinterTwinState } from '../../../../../src/workflows/twins/printer/printer-states';

const { PLATING, IDLING, PRINTING, HARVESTING, SERVICING, OFFLINE } = PRINTER_STATE;
const PLATE = 'PLT-7';
const JOB: PrintJob = { needId: 'need-1', orderId: 'A-1042', gcodeUrl: 'http://assets.invalid/esc-1/frame.3mf', sha256: 'abc', attempt: 1 };
const twin = (state: PrinterTwinState['state'], overrides: Partial<PrinterTwinState> = {}): PrinterTwinState =>
  ({ state, plateSerial: PLATE, job: null, orderId: null, code: null, ...overrides });

describe('nextPrinterState', () => {
  it('ends the twin on a stop', () => {
    expect(nextPrinterState(twin(IDLING), { kind: 'stop' })).toBeNull();
  });

  it('stays as it is when asked to wait again', () => {
    const printing = twin(PRINTING, { job: JOB });
    expect(nextPrinterState(printing, { kind: 'again' })).toBe(printing);
  });

  it('idles once a plate is aboard, and waits for a plate when it has none', () => {
    const unplated = twin(PLATING, { plateSerial: null });
    expect(nextPrinterState(unplated, { kind: 'plated', plateSerial: PLATE })).toEqual(twin(IDLING));
    expect(nextPrinterState(unplated, { kind: 'plated', plateSerial: null })).toEqual(unplated);
  });

  it('prints the job a broker bound to it while it idles', () => {
    expect(nextPrinterState(twin(IDLING), { kind: 'bound', job: JOB })).toEqual(twin(PRINTING, { job: JOB }));
  });

  it.each([PLATING, PRINTING, HARVESTING, SERVICING, OFFLINE])('takes no job while %s', (state) => {
    const busy = twin(state);
    expect(nextPrinterState(busy, { kind: 'bound', job: JOB })).toBe(busy);
  });

  it('waits for the harvest after a good print and keeps its plate and the order\'s print', () => {
    expect(nextPrinterState(twin(PRINTING, { job: JOB }), { kind: 'printed', ok: true }))
      .toEqual(twin(HARVESTING, { job: JOB, orderId: 'A-1042' }));
  });

  it('keeps the order\'s print while the harvest is asked for again', () => {
    const harvesting = twin(HARVESTING, { job: JOB, orderId: 'A-1042' });
    expect(nextPrinterState(harvesting, { kind: 'again' })).toBe(harvesting);
  });

  it('goes to servicing after a failed print', () => {
    expect(nextPrinterState(twin(PRINTING, { job: JOB }), { kind: 'printed', ok: false, code: 'filament-out' }))
      .toEqual(twin(SERVICING, { orderId: 'A-1042', code: 'filament-out' }));
  });

  it('goes to servicing on trouble and drops its job', () => {
    expect(nextPrinterState(twin(PRINTING, { job: JOB }), { kind: 'trouble' })).toEqual(twin(SERVICING, { orderId: 'A-1042' }));
    expect(nextPrinterState(twin(IDLING), { kind: 'trouble', code: 'door-open' })).toEqual(twin(SERVICING, { code: 'door-open' }));
  });

  it('keeps the order aboard when trouble comes after the print', () => {
    expect(nextPrinterState(twin(HARVESTING, { job: JOB, orderId: 'A-1042' }), { kind: 'trouble', code: 'harvest-cancelled' }))
      .toEqual(twin(SERVICING, { orderId: 'A-1042', code: 'harvest-cancelled' }));
  });

  it('goes offline with its plate while it idles, and idles again once it is seen', () => {
    expect(nextPrinterState(twin(IDLING), { kind: 'offline' })).toEqual(twin(OFFLINE));
    expect(nextPrinterState(twin(OFFLINE), { kind: 'online' })).toEqual(twin(IDLING));
  });

  it('goes to servicing with the reason once it has stayed offline', () => {
    expect(nextPrinterState(twin(OFFLINE), { kind: 'trouble', code: 'offline' })).toEqual(twin(SERVICING, { code: 'offline' }));
  });

  it.each([PLATING, PRINTING, HARVESTING, SERVICING])('keeps its state on presence news while %s', (state) => {
    const busy = twin(state);
    expect(nextPrinterState(busy, { kind: 'offline' })).toBe(busy);
    expect(nextPrinterState(busy, { kind: 'online' })).toBe(busy);
  });

  it('forgets the order and the trouble once it holds a blank plate', () => {
    const harvesting = twin(HARVESTING, { job: JOB, orderId: 'A-1042' });
    expect(nextPrinterState(harvesting, { kind: 'plated', plateSerial: 'PLT-8' })).toEqual(twin(IDLING, { plateSerial: 'PLT-8' }));
    const servicing = twin(SERVICING, { orderId: 'A-1042', code: 'filament-out' });
    expect(nextPrinterState(servicing, { kind: 'serviced', plateSerial: PLATE })).toEqual(twin(IDLING));
  });

  it('returns from servicing idle with a plate, or waiting for one', () => {
    expect(nextPrinterState(twin(SERVICING), { kind: 'serviced', plateSerial: 'PLT-8' })).toEqual(twin(IDLING, { plateSerial: 'PLT-8' }));
    expect(nextPrinterState(twin(SERVICING), { kind: 'serviced', plateSerial: null })).toEqual(twin(PLATING, { plateSerial: null }));
  });
});
