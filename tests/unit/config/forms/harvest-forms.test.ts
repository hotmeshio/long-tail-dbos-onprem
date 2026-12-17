import { describe, expect, it } from 'vitest';

import { BATCH_HARVEST_START_FORM, BATCH_HARVEST_WALK_FORM, PRINT_HARVEST_FORM } from '../../../../src/config/forms/harvest-forms';
import { ROLE } from '../../../../src/modules/constants';
import { FRAME_VERDICT, PRINTER_VERDICT } from '../../../../src/modules/manual-line';

const values = (field: { 'x-lt-options': Array<{ value: string }> }) => field['x-lt-options'].map((option) => option.value);
const sectionOf = (field: Record<string, unknown>) => field['x-lt-section'];

describe('PRINT_HARVEST_FORM', () => {
  const { properties } = PRINT_HARVEST_FORM;

  it('starts at a good frame and a printer that keeps printing, so a clean harvest is one submit', () => {
    expect(properties.frame.default).toBe(FRAME_VERDICT.GOOD);
    expect(values(properties.frame)).toEqual([FRAME_VERDICT.GOOD, FRAME_VERDICT.BAD]);
    expect(properties.printer.default).toBe(PRINTER_VERDICT.KEEP);
    expect(values(properties.printer)).toEqual([PRINTER_VERDICT.KEEP, PRINTER_VERDICT.REPAIR]);
  });

  it('asks why a frame is bad from the pinned print failures, only when it is bad', () => {
    expect(properties.failReason).toMatchObject({ 'x-lt-options': 'lookup.printFails.items', 'x-lt-showIf': 'resolver.frame=bad' });
  });

  it('asks what is wrong with the printer from the pinned service reasons, only when it goes for repair', () => {
    expect(properties.repairReason).toMatchObject({ 'x-lt-options': 'lookup.serviceReasons.items', 'x-lt-showIf': 'resolver.printer=repair' });
  });

  it('decides the frame and the printer in sections of their own', () => {
    expect(sectionOf(properties.frame)).toBe(sectionOf(properties.failReason));
    expect(sectionOf(properties.printer)).toBe(sectionOf(properties.repairReason));
    expect(sectionOf(properties.frame)).not.toBe(sectionOf(properties.printer));
  });

  it('requires each verdict, and each reason while it shows, with no way to cancel the frame from the form', () => {
    expect(PRINT_HARVEST_FORM.required).toEqual(['frame', 'failReason', 'printer', 'repairReason']);
    expect(PRINT_HARVEST_FORM['x-lt-labels']).toEqual({ cancel: false });
    expect(PRINT_HARVEST_FORM['x-lt-help']).toContain('{{metadata.unitId}}');
  });
});

describe('BATCH_HARVEST_START_FORM', () => {
  it('submits on claim and hands the person to their walk', () => {
    expect(BATCH_HARVEST_START_FORM['x-lt-submit-on-claim']).toBe(true);
    expect(BATCH_HARVEST_START_FORM['x-lt-transition']).toBe(true);
    expect(BATCH_HARVEST_START_FORM.properties.frameCount.readOnly).toBe(true);
  });

  it('says a new bag gets a printed label, and frames printed again go in the bag waiting by printing', () => {
    expect(BATCH_HARVEST_START_FORM.properties.newBag['x-lt-showIf']).toBe('metadata.bag=new');
    expect(BATCH_HARVEST_START_FORM.properties.existingBag['x-lt-showIf']).toBe('metadata.bag=existing');
    expect(BATCH_HARVEST_START_FORM.properties.existingBag.default).toContain('No new label');
  });
});

describe('BATCH_HARVEST_WALK_FORM', () => {
  const list = BATCH_HARVEST_WALK_FORM.properties.myFrames;
  const guard = BATCH_HARVEST_WALK_FORM['x-lt-submit-guard'];

  it("lists the walker's own frames of the set, and the guard reads the same query", () => {
    expect(list['x-lt-widget']).toBe('escalation-list');
    expect(list['x-lt-query']).toMatchObject({ role: ROLE.PRINT_HARVESTING, status: 'pending', facets: { salesOrderId: '{{metadata.salesOrderId}}' }, assigned: 'me' });
    const { limit: _limit, ...query } = list['x-lt-query'];
    expect(guard.query).toEqual(query);
  });

  it("names no field after a facet the walk's row carries, since the form prefills from the row's metadata", () => {
    const facets = ['salesOrderId', 'bagKey', 'line', 'unitCount', 'phase', 'bag', 'frameCount', 'frames', 'printers'];
    for (const key of Object.keys(BATCH_HARVEST_WALK_FORM.properties)) expect(facets).not.toContain(key);
  });

  it('bags a frame in place as good, its printer still printing', () => {
    expect(list['x-lt-actions'][0].resolverPayload).toEqual({ frame: FRAME_VERDICT.GOOD, printer: PRINTER_VERDICT.KEEP });
  });

  it('closes itself once no frame is left, then returns to the harvest list', () => {
    expect(guard).toMatchObject({ mustBeEmpty: true, autoResolveWhenEmpty: true });
    expect(BATCH_HARVEST_WALK_FORM['x-lt-transition-done']).toBe(`/escalations/available?role=${ROLE.BATCH_HARVESTING}`);
  });
});
