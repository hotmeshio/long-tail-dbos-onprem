import { describe, expect, it } from 'vitest';

import { SET_ROLES, scanSchemes } from '../../../src/config/scan-schemes';
import { ESCALATION_STATUS, ESCALATION_SUBTYPE, ROLE, SCAN_SCHEME } from '../../../src/modules/constants';
import { BAG_LABEL } from '../../../src/modules/manual-line';

const schemeOf = (version: number) => {
  const scheme = scanSchemes.find((candidate) => candidate.version === version);
  if (!scheme) throw new Error(`no scheme ${version}`);
  return scheme;
};
const stepsOf = (version: number) => schemeOf(version).rules?.[0]?.steps ?? [];

describe('scanSchemes', () => {
  it('declares one scheme per version', () => {
    const versions = scanSchemes.map((scheme) => scheme.version);
    expect(versions).toEqual([SCAN_SCHEME.BADGE, SCAN_SCHEME.UNIT, SCAN_SCHEME.BAG, SCAN_SCHEME.PRINTER, SCAN_SCHEME.PLATE]);
    expect(new Set(versions).size).toBe(versions.length);
  });

  it('makes a badge a short grant spent by the next scan', () => {
    const badge = schemeOf(SCAN_SCHEME.BADGE);
    expect(badge.kind).toBe('identity');
    expect(badge.grant_ttl_seconds).toBe(120);
    expect(badge.grant_max_uses).toBe(1);
  });

  it("holds a scanned unit and expects its sales order's bag next", () => {
    const [hold] = stepsOf(SCAN_SCHEME.UNIT);
    expect(schemeOf(SCAN_SCHEME.UNIT).target_facet).toBe('unitId');
    expect(hold.verb).toBe('hold');
    expect(hold.query).toEqual({ roles: [ROLE.PACKAGING], status: ESCALATION_STATUS.PENDING });
    expect(hold.params?.hold?.headline).toBe('{item.salesOrderId}');
    expect(hold.params?.hold?.expect?.schemes).toEqual([SCAN_SCHEME.BAG]);
  });

  it("claims and opens a manual set's row wherever it waits, under a badge, once no unit is held", () => {
    const [, work] = stepsOf(SCAN_SCHEME.BAG);
    expect(work.verb).toBe('claim-show-detail');
    expect(work.requireActingIdentity).toBe(true);
    expect(work.query).toEqual({ roles: SET_ROLES, status: ESCALATION_STATUS.PENDING });
    expect(SET_ROLES).toEqual([ROLE.BATCH_HARVESTING, ROLE.GLUING, ROLE.TRIMMING, ROLE.QUALITY_INSPECTING, ROLE.MANUAL_REVIEWING]);
  });

  it('prints the bag label from the bag scheme on thermal stock, its code beside what it does', () => {
    const [label] = schemeOf(SCAN_SCHEME.BAG).labels ?? [];
    expect(label).toMatchObject({ name: BAG_LABEL.TEMPLATE, media: 'thermal-4x2', symbology: 'code128' });
    expect(label.codes).toEqual([{ category: '0', tone: 'solid', caption: 'Scan to work this bag' }]);
    expect(label.text).toEqual({ title: '{target}', lines: ['{item.unitCount} frames', '{item.line}'] });
  });

  it('puts the held unit in the open bag of its own sales order, under a badge', () => {
    const [place] = stepsOf(SCAN_SCHEME.BAG);
    expect(schemeOf(SCAN_SCHEME.BAG).target_facet).toBe('salesOrderId');
    expect(place.verb).toBe('accumulate');
    expect(place.requireActingIdentity).toBe(true);
    expect(place.subject).toEqual({ schemes: [SCAN_SCHEME.UNIT] });
    expect(place.match).toEqual({ target: ['{subject.salesOrderId}'] });
    expect(place.params?.itemKey).toBe('{subject.unitId}');
    expect(place.params?.accumulate).toEqual({ from: 'subject', container: { roles: [ROLE.COLLATING], subtypes: [ESCALATION_SUBTYPE.COLLATING] } });
  });

  it('refuses a wrong bag, a closed bag and a bag that is not open yet', () => {
    const [place] = stepsOf(SCAN_SCHEME.BAG);
    expect(place.refuse?.markdown).toContain('{subject.salesOrderId}');
    expect(place.refuse?.conflict).toBeTruthy();
    expect(place.refuse?.missing).toContain('No open bag');
  });

  it('shows a scanned bag with its count', () => {
    const [, , present] = stepsOf(SCAN_SCHEME.BAG);
    expect(present.verb).toBe('present');
    expect(present.choices?.map((choice) => choice.verb)).toEqual(['show-detail']);
  });

  it('opens what a scanned printer waits on a person for, including the frame it holds on the manual line', () => {
    const printer = schemeOf(SCAN_SCHEME.PRINTER);
    const [tend] = stepsOf(SCAN_SCHEME.PRINTER);
    expect(printer.target_facet).toBe('serialNumber');
    expect(printer.rules?.[0]?.category).toBe('1');
    expect(tend.verb).toBe('claim-show-detail');
    expect(tend.query).toEqual({ roles: [ROLE.HARVESTING, ROLE.PRINT_HARVESTING, ROLE.PLATING, ROLE.PRINT_SERVICING], status: ESCALATION_STATUS.PENDING });
  });

  it('shows the unit riding a scanned plate, in any unit queue', () => {
    const [present] = stepsOf(SCAN_SCHEME.PLATE);
    expect(schemeOf(SCAN_SCHEME.PLATE).target_facet).toBe('carrierId');
    expect(present.verb).toBe('present');
    expect(present.query).toEqual({
      roles: [ROLE.PRINTING, ROLE.MOUNTING, ROLE.EDGING, ROLE.INSPECTING, ROLE.PACKAGING, ROLE.AUTOMATED_REVIEWING],
      status: ESCALATION_STATUS.PENDING,
    });
    expect(present.choices?.map((choice) => choice.verb)).toEqual(['show-detail', 'cancel']);
  });

  it('lets a reviewer send the unit on a scanned plate to automated reviewing', () => {
    const [present] = stepsOf(SCAN_SCHEME.PLATE);
    const pull = present.choices?.find((choice) => choice.verb === 'cancel');
    expect(pull?.label).toBe('Send to automated reviewing');
    expect(pull?.roles).toEqual([ROLE.AUTOMATED_REVIEWING]);
    expect(pull?.requireActingIdentity).toBe(true);
  });
});
