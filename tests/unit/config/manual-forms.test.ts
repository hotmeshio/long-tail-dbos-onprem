import { describe, expect, it } from 'vitest';

import { HARVEST_FORM, MANUAL_REVIEW_FORM, stationForm } from '../../../src/config/manual-forms';
import { ROLE } from '../../../src/modules/constants';
import { MANUAL_STEP, SET_OUTCOME } from '../../../src/modules/manual-line';

const values = (field: { 'x-lt-options': Array<{ value: string }> }) => field['x-lt-options'].map((option) => option.value);
const PROBLEM = `resolver.outcome=${SET_OUTCOME.PROBLEM}`;

describe('stationForm', () => {
  const form = stationForm(ROLE.TRIMMING);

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
    expect(form.properties.sendBackTo).toMatchObject({ 'x-lt-options': 'lookup.route.sendBack.trimming', 'x-lt-showIf': PROBLEM });
    expect(stationForm(ROLE.QUALITY_INSPECTING).properties.sendBackTo['x-lt-options']).toBe('lookup.route.sendBack.quality-inspecting');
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

describe('HARVEST_FORM', () => {
  it('tells the harvester to start a bag from the label, or to grab the bag waiting by printing', () => {
    expect(HARVEST_FORM.properties.newBag['x-lt-showIf']).toBe('metadata.bag=new');
    expect(HARVEST_FORM.properties.existingBag['x-lt-showIf']).toBe('metadata.bag=existing');
  });

  it("confirms the harvest's pinned checklist, ticked to start", () => {
    expect(HARVEST_FORM.properties.checks).toMatchObject({ 'x-lt-source': 'lookup.checks.items', 'x-lt-default-checked': true, 'x-lt-require-all': true });
    expect(HARVEST_FORM.properties.checks).not.toHaveProperty('x-lt-showIf');
  });

  it("picks failed frames and printers for repair from the row's own lists, each with a reason from its own lookup", () => {
    expect(HARVEST_FORM.properties.failed['x-lt-options']).toBe('envelope.frames');
    expect(HARVEST_FORM.properties.repair['x-lt-options']).toBe('envelope.printers');
    expect(HARVEST_FORM.properties.failReason).toMatchObject({ 'x-lt-options': 'lookup.printFails.items', 'x-lt-showIf': 'resolver.failed' });
    expect(HARVEST_FORM.properties.repairReason).toMatchObject({ 'x-lt-options': 'lookup.serviceReasons.items', 'x-lt-showIf': 'resolver.repair' });
    expect(HARVEST_FORM.required).toEqual(['checks', 'failReason', 'repairReason']);
  });
});

describe('MANUAL_REVIEW_FORM', () => {
  it('sends a stopped set to a step on the pinned route, printing only the frames picked', () => {
    expect(MANUAL_REVIEW_FORM.required).toEqual(['next']);
    expect(MANUAL_REVIEW_FORM.properties.next['x-lt-options']).toBe('lookup.route.steps');
    expect(MANUAL_REVIEW_FORM.properties.frames['x-lt-showIf']).toBe(`resolver.next=${MANUAL_STEP.PRINTING}`);
  });
});
