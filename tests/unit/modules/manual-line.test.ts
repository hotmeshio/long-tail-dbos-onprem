import { describe, expect, it } from 'vitest';

import { ROLE } from '../../../src/modules/constants';
import {
  HARVEST_PHASE, LINE, MANUAL_STATIONS, MANUAL_STEP, WALK_MINUTES, crossesLines, framePrintRunId, lineOfSalesOrder, manualOrderRunId, repairCode,
} from '../../../src/modules/manual-line';

describe('lineOfSalesOrder', () => {
  it('sends an odd sales order number to the automated line and an even one to the manual line', () => {
    expect(lineOfSalesOrder('S-1001')).toBe(LINE.AUTOMATED);
    expect(lineOfSalesOrder('S-5007')).toBe(LINE.AUTOMATED);
    expect(lineOfSalesOrder('S-1002')).toBe(LINE.MANUAL);
    expect(lineOfSalesOrder('SO-80')).toBe(LINE.MANUAL);
  });

  it('reads the last run of digits in the id', () => {
    expect(lineOfSalesOrder('2026-S-0003')).toBe(LINE.AUTOMATED);
    expect(lineOfSalesOrder('S-1004-B')).toBe(LINE.MANUAL);
  });

  it('sends an id with no number to the automated line', () => {
    expect(lineOfSalesOrder('T-ABCDEF')).toBe(LINE.AUTOMATED);
    expect(lineOfSalesOrder('')).toBe(LINE.AUTOMATED);
  });

  it('sends every order to the site\'s own line when it runs no manual line', () => {
    expect(lineOfSalesOrder('S-1002', ['line-01'])).toBe(LINE.AUTOMATED);
    expect(['S-1001', 'S-1002'].map((id) => lineOfSalesOrder(id, ['cell-0']))).toEqual(['cell-0', 'cell-0']);
    expect(lineOfSalesOrder('S-1002', ['cell-0', LINE.MANUAL])).toBe(LINE.MANUAL);
  });
});

describe('the manual line', () => {
  it('meets gluing, trimming and quality inspecting in order', () => {
    expect(MANUAL_STATIONS).toEqual([ROLE.GLUING, ROLE.HAND_TRIMMING, ROLE.QUALITY_INSPECTING]);
    expect(MANUAL_STEP.REVIEWING).toBe(ROLE.MANUAL_REVIEWING);
  });

  it('names its runs', () => {
    expect(manualOrderRunId('esc-1')).toBe('esc-1-manual');
    expect(framePrintRunId('esc-1-manual', 'A-1-1', 2)).toBe('esc-1-manual-A-1-1-2');
  });

  it('harvests in two phases, the walker holding the frames for a shift', () => {
    expect(HARVEST_PHASE).toEqual({ START: 1, WALK: 2 });
    expect(WALK_MINUTES).toBe(480);
  });

  it('says why a printer went for repair', () => {
    expect(repairCode('nozzle-clog')).toBe('sent-for-repair:nozzle-clog');
    expect(repairCode(null)).toBe('sent-for-repair:other');
  });
});

describe('crossesLines', () => {
  it('says a move between the automated and manual lines crosses, and a move within either does not', () => {
    expect(crossesLines('line-01', 'line-02')).toBe(true);
    expect(crossesLines('line-02', 'line-01')).toBe(true);
    expect(crossesLines('line-01', 'line-03')).toBe(false);
    expect(crossesLines('line-02', 'line-02')).toBe(false);
  });
});
