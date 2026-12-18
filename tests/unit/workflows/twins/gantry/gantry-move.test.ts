import { Machines } from '@hotmeshio/long-tail';
import { describe, expect, it } from 'vitest';

import { PLACE_RESULT } from '../../../../../src/fleets/spec/protocol';
import { printerUuid } from '../../../../../src/floor/printer-identity';
import { GANTRY_FAIL, GANTRY_MOVE, GANTRY_RECIPE, GANTRY_STAGE, GANTRY_STATE, ROLE, STOP_KIND } from '../../../../../src/modules/constants';
import { gantryActionId, moveDescription, moveHandoff, moveOf, moveWatch, readMove, readStanding } from '../../../../../src/workflows/twins/gantry/gantry-move';
import type { GantryStopJob } from '../../../../../src/workflows/twins/gantry/gantry-states';

const KEY = 'twin-gantry-01-2-working';
const ACTION = gantryActionId(KEY);
const GANTRY = { siteId: 'site-1', fleetId: 'gantry', machineId: 'gantry-01', serialNumber: 'gantry-01', plateType: 'textured-pei' };
const HARVEST: GantryStopJob = {
  needId: 'n-1', serialNumber: 'PRN-001', machineId: 'p1s-01', position: 1, kind: STOP_KIND.HARVEST, move: GANTRY_MOVE.UNLOAD,
  carrierId: 'PL-1', unitId: 'A-1042-1', line: 'line-01', printJobId: 'twin-p1s-01-3-printing',
};
const PLATE: GantryStopJob = { ...HARVEST, kind: STOP_KIND.PLATE, move: GANTRY_MOVE.LOAD, carrierId: null, unitId: null, printJobId: null };

const item = (kind: string, fields: Record<string, unknown>) => ({ itemKey: kind, payload: { kind, ...fields } });
const arrived = (swap = true) => item('arrived', { carrierId: 'PL-1', detail: { swap } });
const placed = (carrierId: string | null, unloaded: string | null = null, result: string | null = PLACE_RESULT.PASS, reasonCode: string | null = null) =>
  item('stage', { stage: GANTRY_STAGE.PLACED, carrierId, detail: { unloadedCarrierId: unloaded, result, reasonCode } });
const bare = item('stage', { stage: GANTRY_STAGE.BARE, carrierId: null });

describe('moveOf and moveDescription', () => {
  it('unloads on a harvest and loads a bare bed, each read as a short sentence', () => {
    expect([moveOf(HARVEST), moveOf({ kind: STOP_KIND.HARVEST }), moveOf(PLATE)]).toEqual([GANTRY_MOVE.UNLOAD, GANTRY_MOVE.UNLOAD, GANTRY_MOVE.LOAD]);
    expect(moveDescription('gantry-01', HARVEST)).toBe('gantry-01 unloads the plate from PRN-001 for A-1042-1');
    expect(moveDescription('gantry-01', PLATE)).toBe('gantry-01 loads a plate on PRN-001');
  });
});

describe('moveHandoff', () => {
  it('parks an unload under its action id, as its one unit: the expected plate, the printer by id and location, and the finished print', () => {
    const row = moveHandoff(KEY, GANTRY, HARVEST);
    expect(ACTION).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(row).toMatchObject({ role: ROLE.GANTRY, type: Machines.ROW_TYPE.HANDOFF, subtype: GANTRY_STATE.WORKING, workflow_id: 'twin-gantry-01' });
    expect(row.metadata).toMatchObject({
      jobId: ACTION, toMachine: 'gantry-01', recipeId: GANTRY_RECIPE, printer: 'PRN-001', unitId: 'A-1042-1',
      units: [{ unitId: ACTION, carrierId: 'PL-1' }],
      parameters: {
        action: GANTRY_MOVE.UNLOAD, targetMachineId: 'PRN-001', printerId: printerUuid('PRN-001'), printerLocation: 'line-01-P01',
        plateType: 'textured-pei', printJobId: 'twin-p1s-01-3-printing~A-1042-1',
      },
    });
    expect(row.signal_key).toBe(Machines.signalKeys.handoff(KEY, 0, 1));
  });

  it('lets the action stand in for the unit on a load, with no plate expected and no print', () => {
    expect(moveHandoff(KEY, GANTRY, PLATE).metadata).toMatchObject({ units: [{ unitId: ACTION, carrierId: null }], parameters: { action: GANTRY_MOVE.LOAD, printJobId: null } });
  });
});

describe('moveWatch', () => {
  it('ends either action at its closing report, a stage: placed for a swap or a load, bare for an unload with no blank', () => {
    expect(moveWatch(GANTRY_MOVE.UNLOAD, ACTION).until.any[0]).toEqual({ on: 'stage' });
    expect(moveWatch(GANTRY_MOVE.LOAD, ACTION).until.any[0]).toEqual({ on: 'stage' });
    expect(moveWatch(GANTRY_MOVE.UNLOAD, ACTION).take.stage).not.toHaveProperty('when');
  });

  it('ends early on a critical alarm or an alarm naming the action, never on a warning about something else', () => {
    const ends = moveWatch(GANTRY_MOVE.UNLOAD, ACTION).until.any.slice(1);
    expect(ends).toEqual([
      { on: 'withdrawn' },
      { on: 'alarm', when: { state: 'raised', level: 'critical' } },
      { on: 'alarm', when: { state: 'raised', jobId: ACTION } },
    ]);
  });
});

describe('readMove', () => {
  it('reads a swap: the plate taken off, and the blank seated', () => {
    const wake = { matched: 'on:stage', $accumulated: [item('started', { carrierId: 'PL-READ' }), arrived(), placed('PL-NEW', 'PL-READ')] };
    expect(readMove(wake, GANTRY_MOVE.UNLOAD, ACTION)).toEqual({ ok: true, code: null, picked: 'PL-READ', placed: 'PL-NEW' });
  });

  it('reads both plates from the placed report alone, when the watch opened after the unload', () => {
    expect(readMove({ $accumulated: [placed('PL-NEW', 'PL-READ')] }, GANTRY_MOVE.UNLOAD, ACTION)).toEqual({ ok: true, code: null, picked: 'PL-READ', placed: 'PL-NEW' });
    const seed = item('seed', { lastJob: { jobId: ACTION, event: 'started', carrierId: 'PL-SEED' } });
    expect(readMove({ $accumulated: [seed, placed('PL-NEW')] }, GANTRY_MOVE.UNLOAD, ACTION).picked).toBe('PL-SEED');
    const other = item('seed', { lastJob: { jobId: 'other', event: 'started', carrierId: 'PL-OLD' } });
    expect(readMove({ $accumulated: [other, placed('PL-NEW')] }, GANTRY_MOVE.UNLOAD, ACTION).picked).toBeNull();
  });

  it('reads an unload that left the bed bare as done with no plate, so the printer asks for a load', () => {
    expect(readMove({ $accumulated: [item('started', { carrierId: 'PL-6' }), arrived(false), bare] }, GANTRY_MOVE.UNLOAD, ACTION))
      .toEqual({ ok: true, code: null, picked: 'PL-6', placed: null });
  });

  it('fails a placed report that read no plate or failed, with its reason', () => {
    expect(readMove({ $accumulated: [placed(null)] }, GANTRY_MOVE.LOAD, ACTION)).toMatchObject({ ok: false, code: GANTRY_FAIL.MOVE_FAILED });
    expect(readMove({ $accumulated: [placed('PL-X', null, PLACE_RESULT.FAIL, 'SEAT_FAILED')] }, GANTRY_MOVE.LOAD, ACTION)).toMatchObject({ ok: false, code: 'SEAT_FAILED' });
  });

  it('reads a load by its placed report, and an unload that never closed as failed with the plate it took', () => {
    expect(readMove({ $accumulated: [placed('PL-NEW')] }, GANTRY_MOVE.LOAD, ACTION)).toEqual({ ok: true, code: null, picked: null, placed: 'PL-NEW' });
    expect(readMove({ $accumulated: [item('started', { carrierId: 'PL-7' }), arrived()] }, GANTRY_MOVE.UNLOAD, ACTION)).toMatchObject({ ok: false, picked: 'PL-7' });
  });

  it("fails a withdrawn action with the gantry's reason, and one the watch timed out on", () => {
    expect(readMove({ $accumulated: [item('withdrawn', { reason: 'PRINTER_UNAVAILABLE' })] }, GANTRY_MOVE.UNLOAD, ACTION)).toMatchObject({ ok: false, code: 'PRINTER_UNAVAILABLE' });
    expect(readMove(false, GANTRY_MOVE.UNLOAD, ACTION)).toEqual({ ok: false, code: GANTRY_FAIL.MOVE_FAILED, picked: null, placed: null });
  });
});

describe('readStanding', () => {
  it("reads the gantry's word on an action the watch lost: in the nest is done and bare, never taken is lost, queued is not yet known", () => {
    expect(readStanding({ kind: 'unloaded', picked: 'PL-7' })).toEqual({ ok: true, code: null, picked: 'PL-7', placed: null });
    expect(readStanding({ kind: 'lost' })).toEqual({ ok: false, code: GANTRY_FAIL.ACTION_LOST, picked: null, placed: null });
    expect(readStanding({ kind: 'pending' })).toBeNull();
  });
});
