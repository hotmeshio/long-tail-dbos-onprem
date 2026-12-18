import { Machines } from '@hotmeshio/long-tail';
import { describe, expect, it } from 'vitest';

import { GANTRY_EVENT, GANTRY_FAIL, GANTRY_MOVE, GANTRY_RECIPE, GANTRY_STATE, ROLE, STOP_KIND } from '../../../../../src/modules/constants';
import { moveDescription, moveHandoff, moveOf, readMove } from '../../../../../src/workflows/twins/gantry/gantry-move';
import type { GantryStopJob } from '../../../../../src/workflows/twins/gantry/gantry-states';

const KEY = 'twin-gantry-01-2-working';
const GANTRY = { siteId: 'site-1', fleetId: 'gantry', machineId: 'gantry-01', serialNumber: 'gantry-01', plateType: 'textured-pei' };
const HARVEST: GantryStopJob = { needId: 'n-1', serialNumber: 'PRN-001', machineId: 'p1s-01', position: 1, kind: STOP_KIND.HARVEST, move: GANTRY_MOVE.UNLOAD, carrierId: 'PL-1', unitId: 'A-1042-1' };
const PLATE: GantryStopJob = { ...HARVEST, kind: STOP_KIND.PLATE, move: GANTRY_MOVE.LOAD, carrierId: null, unitId: null };

const item = (kind: string, fields: Record<string, unknown>) => ({ itemKey: kind, payload: { kind, ...fields } });
const arrived = (placed: string | null) => item('arrived', { detail: { placedCarrierId: placed } });

describe('moveOf', () => {
  it('unloads on a harvest and loads a bare bed', () => {
    expect(moveOf(HARVEST)).toBe(GANTRY_MOVE.UNLOAD);
    expect(moveOf({ kind: STOP_KIND.HARVEST })).toBe(GANTRY_MOVE.UNLOAD);
    expect(moveOf(PLATE)).toBe(GANTRY_MOVE.LOAD);
  });
});

describe('moveDescription', () => {
  it('reads each action as a short sentence', () => {
    expect(moveDescription('gantry-01', HARVEST)).toBe('gantry-01 unloads the plate from PRN-001 for A-1042-1');
    expect(moveDescription('gantry-01', PLATE)).toBe('gantry-01 loads a plate on PRN-001');
    expect(moveDescription('gantry-01', { ...HARVEST, unitId: null })).toBe('gantry-01 unloads the plate from PRN-001');
  });
});

describe('moveHandoff', () => {
  it('parks an unload as a handoff to the gantry with the expected plate and the action as parameters', () => {
    const row = moveHandoff(KEY, GANTRY, HARVEST);
    expect(row).toMatchObject({ role: ROLE.GANTRY, type: Machines.ROW_TYPE.HANDOFF, subtype: GANTRY_STATE.WORKING, workflow_id: 'twin-gantry-01' });
    expect(row.metadata).toMatchObject({
      jobId: KEY, toMachine: 'gantry-01', fromMachine: null, recipeId: GANTRY_RECIPE, recipeVersion: '1', printer: 'PRN-001', unitId: 'A-1042-1',
      units: [{ unitId: 'A-1042-1', carrierId: 'PL-1' }],
      parameters: { action: GANTRY_MOVE.UNLOAD, targetMachineId: 'PRN-001', plateType: 'textured-pei' },
    });
    expect(row.signal_key).toBe(Machines.signalKeys.handoff(KEY, 0, 1));
  });

  it('lets the job stand in for the unit on a load, with no plate expected', () => {
    expect(moveHandoff(KEY, GANTRY, PLATE).metadata).toMatchObject({ units: [{ unitId: KEY, carrierId: null }], parameters: { action: GANTRY_MOVE.LOAD } });
  });
});

describe('readMove', () => {
  it('reads an arrived unload: the plate seated, and the plate read at pick from the started item', () => {
    const wake = { matched: 'on:arrived', $accumulated: [item('started', { carrierId: 'PL-READ' }), arrived('PL-NEW')] };
    expect(readMove(wake, GANTRY_MOVE.UNLOAD, KEY)).toEqual({ ok: true, code: null, picked: 'PL-READ', placed: 'PL-NEW' });
  });

  it("reads the picked plate from the watch's seed when the start came before the watch opened", () => {
    const seed = item('seed', { lastJob: { jobId: KEY, event: 'started', carrierId: 'PL-SEED' } });
    expect(readMove({ $accumulated: [seed, arrived('PL-NEW')] }, GANTRY_MOVE.UNLOAD, KEY).picked).toBe('PL-SEED');
  });

  it("leaves a seed of another job, or of another event, alone", () => {
    const otherJob = item('seed', { lastJob: { jobId: 'job-old', event: 'started', carrierId: 'PL-OLD' } });
    const otherEvent = item('seed', { lastJob: { jobId: KEY, event: 'finished', carrierId: 'PL-OLD' } });
    expect(readMove({ $accumulated: [otherJob, arrived('PL-NEW')] }, GANTRY_MOVE.UNLOAD, KEY).picked).toBeNull();
    expect(readMove({ $accumulated: [otherEvent, arrived('PL-NEW')] }, GANTRY_MOVE.UNLOAD, KEY).picked).toBeNull();
  });

  it('falls back to the TRAY_PICKED stage for the picked plate', () => {
    const stage = item('stage', { stage: GANTRY_EVENT.TRAY_PICKED, detail: { carrierId: 'PL-TRAY' } });
    expect(readMove({ $accumulated: [stage, arrived('PL-NEW')] }, GANTRY_MOVE.UNLOAD, KEY).picked).toBe('PL-TRAY');
  });

  it('reads the seated plate from the EMPTY_TRAY_PLACED event when the end does not name it', () => {
    const placedTray = item('stage', { stage: GANTRY_EVENT.EMPTY_TRAY_PLACED, detail: { carrierId: 'PL-BLANK' } });
    expect(readMove({ $accumulated: [placedTray, arrived(null)] }, GANTRY_MOVE.UNLOAD, KEY)).toMatchObject({ ok: true, placed: 'PL-BLANK' });
  });

  it('fails an arrived unload or load that names no seated plate', () => {
    expect(readMove({ $accumulated: [arrived(null)] }, GANTRY_MOVE.UNLOAD, KEY)).toMatchObject({ ok: false, code: GANTRY_FAIL.MOVE_FAILED, placed: null });
    expect(readMove({ $accumulated: [arrived(null)] }, GANTRY_MOVE.LOAD, KEY).ok).toBe(false);
  });

  it("fails a withdrawn action with the gantry's reason", () => {
    expect(readMove({ $accumulated: [item('withdrawn', { reason: GANTRY_FAIL.NO_PART_ON_BED })] }, GANTRY_MOVE.UNLOAD, KEY))
      .toEqual({ ok: false, code: GANTRY_FAIL.NO_PART_ON_BED, picked: null, placed: null });
  });

  it('fails an action the watch timed out on, or one with no ending', () => {
    expect(readMove(false, GANTRY_MOVE.UNLOAD, KEY)).toEqual({ ok: false, code: GANTRY_FAIL.MOVE_FAILED, picked: null, placed: null });
    expect(readMove({ $accumulated: [] }, GANTRY_MOVE.UNLOAD, KEY).code).toBe(GANTRY_FAIL.MOVE_FAILED);
  });
});
