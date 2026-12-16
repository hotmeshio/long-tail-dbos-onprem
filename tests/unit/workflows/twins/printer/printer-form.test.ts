import { describe, expect, it } from 'vitest';
// The same list-token check Long Tail runs before it stores an embedded form.
import { formSchemaTokenError } from '@hotmeshio/long-tail/build/shared/form-validation/form-schema-tokens';

import { PRINTER_ACTION, PRINTER_STATE, actionCode } from '../../../../../src/modules/constants';
import { interceptNote, interceptOf, printerFormFor } from '../../../../../src/workflows/twins/printer/printer-form';

const actions = (state: Parameters<typeof printerFormFor>[0]) =>
  ((printerFormFor(state).properties as any).action['x-lt-options'] as Array<{ value: string }>).map((o) => o.value);

describe('printerFormFor', () => {
  it('passes the list-token check in every state the twin embeds it', () => {
    for (const state of [PRINTER_STATE.PRINTING, PRINTER_STATE.IDLING, PRINTER_STATE.PLATING]) {
      expect(formSchemaTokenError(printerFormFor(state))).toBeNull();
    }
  });

  it('offers send home and pause while printing, send home otherwise', () => {
    expect(actions(PRINTER_STATE.PRINTING)).toEqual([PRINTER_ACTION.SEND_HOME, PRINTER_ACTION.PAUSE]);
    expect(actions(PRINTER_STATE.IDLING)).toEqual([PRINTER_ACTION.SEND_HOME]);
    expect(actions(PRINTER_STATE.PLATING)).toEqual([PRINTER_ACTION.SEND_HOME]);
  });

  it('asks for a reason once an action is chosen, the detail for other, and the layer only while printing', () => {
    const props = printerFormFor(PRINTER_STATE.PRINTING).properties as Record<string, any>;
    expect(props.reason['x-lt-showIf']).toBe('resolver.action');
    expect(props.reason['x-lt-options']).toBe('lookup.serviceReasons.items');
    expect(props.defects['x-lt-options']).toBe('lookup.defects.items');
    expect(props.reasonDetail['x-lt-showIf']).toBe('resolver.reason=other');
    expect(props.layer['x-lt-showIf']).toBe('escalation.subtype=printing');
    expect(printerFormFor(PRINTER_STATE.PRINTING).required).toEqual(['action']);
  });
});

describe('a person’s answer', () => {
  it('is an intercept only when it names an action', () => {
    expect(interceptOf({ action: 'send-home', reason: 'spaghetti' })).toMatchObject({ action: 'send-home' });
    expect(interceptOf({ needId: 'n-1', unitId: 'T-1' })).toBeNull();
    expect(interceptOf({ action: 'reboot' })).toBeNull();
    expect(interceptOf(null)).toBeNull();
  });

  it('reads as one line for servicing, and as a code', () => {
    expect(interceptNote({ action: 'send-home', reasonDetail: ' bed cracked ', defects: ['gaps'], layer: 0, note: 'call me' })).toBe('bed cracked · defects: gaps · layer 0 · call me');
    expect(interceptNote({ action: 'pause' })).toBeNull();
    expect(actionCode(PRINTER_ACTION.SEND_HOME, 'warping')).toBe('sent-home:warping');
    expect(actionCode(PRINTER_ACTION.PAUSE, null)).toBe('paused:other');
  });
});
