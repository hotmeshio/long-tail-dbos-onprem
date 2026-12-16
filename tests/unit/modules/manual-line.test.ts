import { describe, expect, it } from 'vitest';

import { ROLE } from '../../../src/modules/constants';
import {
  LINE, MANUAL_STATIONS, MANUAL_STEP, crossesLines, framePrintRunId, handPickKey, lineOfSalesOrder, manualOrderRunId, repairCode, sendBackSteps,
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
});

describe('the manual line', () => {
  it('meets gluing, trimming and quality inspecting in order', () => {
    expect(MANUAL_STATIONS).toEqual([ROLE.GLUING, ROLE.TRIMMING, ROLE.QUALITY_INSPECTING]);
    expect(MANUAL_STEP.REVIEWING).toBe(ROLE.MANUAL_REVIEWING);
  });

  it('lets a station send its set back to printing or any station before it', () => {
    expect(sendBackSteps(ROLE.GLUING)).toEqual([MANUAL_STEP.PRINTING]);
    expect(sendBackSteps(ROLE.TRIMMING)).toEqual([MANUAL_STEP.PRINTING, ROLE.GLUING]);
    expect(sendBackSteps(ROLE.QUALITY_INSPECTING)).toEqual([MANUAL_STEP.PRINTING, ROLE.GLUING, ROLE.TRIMMING]);
  });

  it('names its runs and the row a printer holds a frame on', () => {
    expect(manualOrderRunId('esc-1')).toBe('esc-1-manual');
    expect(framePrintRunId('esc-1-manual', 'A-1-1', 2)).toBe('esc-1-manual-A-1-1-2');
    expect(handPickKey('A-1-1', 2)).toBe('hand-pick-A-1-1-2');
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
