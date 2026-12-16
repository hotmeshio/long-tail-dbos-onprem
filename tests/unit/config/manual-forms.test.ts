import { describe, expect, it } from 'vitest';

import { HARVEST_FORM, MANUAL_REVIEW_FORM, stationForm } from '../../../src/config/manual-forms';
import { ROLE } from '../../../src/modules/constants';
import { MANUAL_STEP, SET_OUTCOME } from '../../../src/modules/manual-line';

const values = (field: { 'x-lt-options': Array<{ value: string }> }) => field['x-lt-options'].map((option) => option.value);

describe('stationForm', () => {
  const form = stationForm(ROLE.TRIMMING);

  it('closes the whole set: work complete, or a problem', () => {
    expect(form.required).toEqual(['outcome']);
    expect(values(form.properties.outcome)).toEqual([SET_OUTCOME.DONE, SET_OUTCOME.PROBLEM]);
    expect(form['x-lt-help']).toContain('{{metadata.salesOrderId}}');
  });

  it("asks for every check on the station's pinned checklist before work complete", () => {
    expect(form.properties.checks).toMatchObject({
      type: 'object', 'x-lt-widget': 'checklist', 'x-lt-source': 'lookup.checks.items', 'x-lt-require-all': true, 'x-lt-showIf': `resolver.outcome=${SET_OUTCOME.DONE}`,
    });
  });

  it("asks a problem's reason from the station's pinned reasons, and sends the set back to printing or an earlier station", () => {
    expect(form.properties.reason).toMatchObject({ 'x-lt-options': 'lookup.reasons.items', 'x-lt-showIf': `resolver.outcome=${SET_OUTCOME.PROBLEM}` });
    expect(values(form.properties.sendBackTo)).toEqual([MANUAL_STEP.PRINTING, ROLE.GLUING]);
    expect(values(stationForm(ROLE.QUALITY_INSPECTING).properties.sendBackTo)).toEqual([MANUAL_STEP.PRINTING, ROLE.GLUING, ROLE.TRIMMING]);
    expect(form.properties.frames).toMatchObject({ 'x-lt-options': 'envelope.frames', 'x-lt-showIf': `resolver.sendBackTo=${MANUAL_STEP.PRINTING}` });
  });
});

describe('HARVEST_FORM', () => {
  it('tells the harvester to start a bag from the label, or to grab the bag waiting by printing', () => {
    expect(HARVEST_FORM.properties.newBag['x-lt-showIf']).toBe('metadata.bag=new');
    expect(HARVEST_FORM.properties.existingBag['x-lt-showIf']).toBe('metadata.bag=existing');
  });

  it("picks failed frames from the row's frames and printers for repair from its printers, each with a reason", () => {
    expect(HARVEST_FORM.properties.failed['x-lt-options']).toBe('envelope.frames');
    expect(HARVEST_FORM.properties.repair['x-lt-options']).toBe('envelope.printers');
    expect(HARVEST_FORM.properties.failReason['x-lt-options']).toBe('lookup.printFails.items');
    expect(HARVEST_FORM.properties.repairReason['x-lt-options']).toBe('lookup.printFails.items');
    expect(HARVEST_FORM).not.toHaveProperty('required');
  });
});

describe('MANUAL_REVIEW_FORM', () => {
  it('sends a stopped set to printing or any station, printing only the frames picked', () => {
    expect(MANUAL_REVIEW_FORM.required).toEqual(['next']);
    expect(values(MANUAL_REVIEW_FORM.properties.next)).toEqual([MANUAL_STEP.PRINTING, ROLE.GLUING, ROLE.TRIMMING, ROLE.QUALITY_INSPECTING]);
    expect(MANUAL_REVIEW_FORM.properties.frames['x-lt-showIf']).toBe(`resolver.next=${MANUAL_STEP.PRINTING}`);
  });
});
