import { describe, expect, it } from 'vitest';

import { MANUAL_REVIEW_FORM, stationForm } from '../../../src/config/manual-forms';
import { ROLE } from '../../../src/modules/constants';
import { MANUAL_STEP, SET_OUTCOME } from '../../../src/modules/manual-line';

const values = (field: { 'x-lt-options': Array<{ value: string }> }) => field['x-lt-options'].map((option) => option.value);
const PROBLEM = `resolver.outcome=${SET_OUTCOME.PROBLEM}`;

describe('stationForm', () => {
  const form = stationForm(ROLE.HAND_TRIMMING);

  it('decides work complete by default, or a problem', () => {
    expect(form.properties.outcome.default).toBe(SET_OUTCOME.DONE);
    expect(values(form.properties.outcome)).toEqual([SET_OUTCOME.DONE, SET_OUTCOME.PROBLEM]);
    expect(form['x-lt-help']).toContain('{{metadata.salesOrderId}}');
  });

  it("shows the station's pinned checklist ticked, unless the person reports a problem", () => {
    expect(form.properties.checks).toEqual({
      type: 'object',
      title: 'Checks',
      'x-lt-widget': 'checklist',
      'x-lt-source': 'lookup.checks.items',
      'x-lt-default-checked': true,
      'x-lt-require-all': true,
      'x-lt-showIf': `resolver.outcome!=${SET_OUTCOME.PROBLEM}`,
    });
  });

  it("asks a problem's reason from the pinned reasons, and where to send the set from the pinned route", () => {
    expect(form.properties.reason).toMatchObject({ 'x-lt-options': 'lookup.reasons.items', 'x-lt-showIf': PROBLEM });
    expect(form.properties.sendBackTo).toMatchObject({ 'x-lt-options': 'lookup.route.sendBack.hand-trimming', 'x-lt-showIf': PROBLEM });
    expect(stationForm(ROLE.QUALITY_INSPECTING).properties.sendBackTo['x-lt-options']).toBe('lookup.route.sendBack.hand-inspecting');
    expect(form.properties.frames).toMatchObject({ 'x-lt-options': 'envelope.frames', 'x-lt-showIf': `resolver.sendBackTo=${MANUAL_STEP.PRINTING}` });
  });

  it("asks for each add-on the row's orders carry, unticked, and hides the list when there are none", () => {
    expect(form.properties.addonChecks).toMatchObject({
      'x-lt-widget': 'checklist',
      'x-lt-source': 'envelope.addonChecks',
      'x-lt-require-all': true,
      'x-lt-showIf': [`resolver.outcome!=${SET_OUTCOME.PROBLEM}`, 'envelope.addonChecks[0].id'],
    });
    expect(form.properties.addonChecks).not.toHaveProperty('x-lt-default-checked');
  });

  it('requires each field while it shows: the checks on work complete, the reason and step on a problem', () => {
    expect(form.required).toEqual(['outcome', 'checks', 'reason', 'sendBackTo']);
  });
});

describe('MANUAL_REVIEW_FORM', () => {
  it('sends a stopped set to a step on the pinned route, printing only the frames picked', () => {
    expect(MANUAL_REVIEW_FORM.required).toEqual(['next']);
    expect(MANUAL_REVIEW_FORM.properties.next['x-lt-options']).toBe('lookup.route.steps');
    expect(MANUAL_REVIEW_FORM.properties.frames['x-lt-showIf']).toBe(`resolver.next=${MANUAL_STEP.PRINTING}`);
  });
});
