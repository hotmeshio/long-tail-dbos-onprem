import { describe, expect, it } from 'vitest';

import { PRINTER_STATE } from '../../../../../src/modules/constants';
import { nextPrinterState, type PrintJob, type PrinterTwinState } from '../../../../../src/workflows/twins/printer/printer-states';

const { PLATING, IDLING, PRINTING, HARVESTING, SERVICING, OFFLINE } = PRINTER_STATE;
const PLATE = 'PLT-7';
const JOB: PrintJob = { needId: 'need-1', unitId: 'A-1042-1', orderId: 'A-1042', gcodeUrl: 'http://assets.invalid/esc-1/frame.3mf', sha256: 'abc', attempt: 1 };
const twin = (state: PrinterTwinState['state'], overrides: Partial<PrinterTwinState> = {}): PrinterTwinState =>
  ({ state, carrierId: PLATE, job: null, unitId: null, code: null, note: null, ...overrides });

describe('nextPrinterState', () => {
  it('ends the twin on a stop', () => {
    expect(nextPrinterState(twin(IDLING), { kind: 'stop' })).toBeNull();
  });

  it('stays as it is when asked to wait again', () => {
    const printing = twin(PRINTING, { job: JOB });
    expect(nextPrinterState(printing, { kind: 'again' })).toBe(printing);
  });

  it('idles once a plate is aboard, and waits for a plate when it has none', () => {
    const unplated = twin(PLATING, { carrierId: null });
    expect(nextPrinterState(unplated, { kind: 'plated', carrierId: PLATE })).toEqual(twin(IDLING));
    expect(nextPrinterState(unplated, { kind: 'plated', carrierId: null })).toEqual(unplated);
  });

  it('idles on its own bed with no plate when it is plateless, after a harvest or servicing', () => {
    const harvested = twin(HARVESTING, { carrierId: null, job: JOB, unitId: JOB.unitId });
    expect(nextPrinterState(harvested, { kind: 'plated', carrierId: null }, true)).toEqual(twin(IDLING, { carrierId: null }));
    expect(nextPrinterState(twin(SERVICING, { carrierId: null }), { kind: 'serviced', carrierId: null }, true)).toEqual(twin(IDLING, { carrierId: null }));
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
      .toEqual(twin(HARVESTING, { job: JOB, unitId: 'A-1042-1' }));
  });

  it('keeps the order\'s print while the harvest is asked for again', () => {
    const harvesting = twin(HARVESTING, { job: JOB, unitId: 'A-1042-1' });
    expect(nextPrinterState(harvesting, { kind: 'again' })).toBe(harvesting);
  });

  it('goes to servicing after a failed print', () => {
    expect(nextPrinterState(twin(PRINTING, { job: JOB }), { kind: 'printed', ok: false, code: 'filament-out' }))
      .toEqual(twin(SERVICING, { unitId: 'A-1042-1', code: 'filament-out' }));
  });

  it('idles again on its plate when a print job never reached the printer, and goes to servicing the second time running', () => {
    const once = nextPrinterState(twin(PRINTING, { job: JOB }), { kind: 'unsent', code: 'no-reply' })!;
    expect(once).toEqual(twin(IDLING, { unsent: 1 }));
    const twice = nextPrinterState({ ...once, state: PRINTING, job: JOB }, { kind: 'unsent', code: 'no-reply' });
    expect(twice).toEqual(twin(SERVICING, { unitId: 'A-1042-1', code: 'no-reply', unsent: 1 }));
    expect(nextPrinterState(twin(HARVESTING, { job: JOB, unsent: 1 }), { kind: 'plated', carrierId: PLATE })).toEqual(twin(IDLING));
  });

  it('goes to servicing on trouble and drops its job', () => {
    expect(nextPrinterState(twin(PRINTING, { job: JOB }), { kind: 'trouble' })).toEqual(twin(SERVICING, { unitId: 'A-1042-1' }));
    expect(nextPrinterState(twin(IDLING), { kind: 'trouble', code: 'door-open' })).toEqual(twin(SERVICING, { code: 'door-open' }));
  });

  it('keeps the order aboard when trouble comes after the print', () => {
    expect(nextPrinterState(twin(HARVESTING, { job: JOB, unitId: 'A-1042-1' }), { kind: 'trouble', code: 'harvest-cancelled' }))
      .toEqual(twin(SERVICING, { unitId: 'A-1042-1', code: 'harvest-cancelled' }));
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
    const harvesting = twin(HARVESTING, { job: JOB, unitId: 'A-1042-1' });
    expect(nextPrinterState(harvesting, { kind: 'plated', carrierId: 'PLT-8' })).toEqual(twin(IDLING, { carrierId: 'PLT-8' }));
    const servicing = twin(SERVICING, { unitId: 'A-1042-1', code: 'filament-out' });
    expect(nextPrinterState(servicing, { kind: 'serviced', carrierId: PLATE })).toEqual(twin(IDLING));
  });

  it('returns from servicing idle with a plate, or waiting for one', () => {
    expect(nextPrinterState(twin(SERVICING), { kind: 'serviced', carrierId: 'PLT-8' })).toEqual(twin(IDLING, { carrierId: 'PLT-8' }));
    expect(nextPrinterState(twin(SERVICING), { kind: 'serviced', carrierId: null })).toEqual(twin(PLATING, { carrierId: null }));
  });

  it('keeps the staged file and the print job of a good print for the harvest', () => {
    const staged = { ...JOB, file: { name: 'A-1042-1.gcode.3mf', url: 'file:///sdcard/cache/A-1042-1.gcode.3mf' }, jobId: 'twin-p1s-01-3-printing' };
    expect(nextPrinterState(twin(PRINTING, { job: JOB }), { kind: 'printed', ok: true, job: staged }))
      .toEqual(twin(HARVESTING, { job: staged, unitId: 'A-1042-1' }));
  });

  it('goes to servicing with the print aboard when the printer pauses it with an error', () => {
    const staged = { ...JOB, jobId: 'twin-p1s-01-3-printing' };
    expect(nextPrinterState(twin(PRINTING, { job: JOB }), { kind: 'paused', code: '07FF-8011', job: staged }))
      .toEqual(twin(SERVICING, { job: { ...staged, paused: true }, unitId: 'A-1042-1', code: '07FF-8011' }));
  });

  it('goes back to the same print once a person resumes it', () => {
    const paused = { ...JOB, jobId: 'twin-p1s-01-3-printing', paused: true };
    expect(nextPrinterState(twin(SERVICING, { job: paused, unitId: 'A-1042-1', code: '07FF-8011' }), { kind: 'resumed' }))
      .toEqual(twin(PRINTING, { job: { ...paused, paused: false }, unitId: 'A-1042-1' }));
    const empty = twin(SERVICING);
    expect(nextPrinterState(empty, { kind: 'resumed' })).toBe(empty);
  });

  it('carries what a person said into servicing, and forgets it once the printer is back', () => {
    const note = 'defects: stringing';
    expect(nextPrinterState(twin(IDLING), { kind: 'trouble', code: 'sent-home:nozzle-clog', note }))
      .toEqual(twin(SERVICING, { code: 'sent-home:nozzle-clog', note }));
    expect(nextPrinterState(twin(PRINTING, { job: JOB }), { kind: 'printed', ok: false, code: 'sent-home:spaghetti', note }))
      .toEqual(twin(SERVICING, { unitId: 'A-1042-1', code: 'sent-home:spaghetti', note }));
    expect(nextPrinterState(twin(PRINTING, { job: JOB }), { kind: 'paused', code: 'paused:warping', job: JOB, note }))
      .toEqual(twin(SERVICING, { job: { ...JOB, paused: true }, unitId: 'A-1042-1', code: 'paused:warping', note }));
    expect(nextPrinterState(twin(SERVICING, { code: 'sent-home:nozzle-clog', note }), { kind: 'serviced', carrierId: PLATE }))
      .toEqual(twin(IDLING));
  });
});
