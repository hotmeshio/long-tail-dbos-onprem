import { Machines } from '@hotmeshio/long-tail';
import { describe, expect, it } from 'vitest';

import { GANTRY_EVENT, GANTRY_FAIL, GANTRY_MOVE, GANTRY_RECIPE, GANTRY_STATE, ROLE, STOP_KIND } from '../../../../../src/modules/constants';
import { moveDescription, moveHandoff, moveOf, readMove } from '../../../../../src/workflows/twins/gantry/gantry-move';
import type { GantryStopJob } from '../../../../../src/workflows/twins/gantry/gantry-states';

const KEY = 'twin-gantry-01-2-working';
const GANTRY = { siteId: 'site-1', fleetId: 'gantry', machineId: 'gantry-01', serialNumber: 'gantry-01', plateType: 'textured-pei' };
const HARVEST: GantryStopJob = { needId: 'n-1', serialNumber: 'PRN-001', machineId: 'p1s-01', position: 1, kind: STOP_KIND.HARVEST, move: GANTRY_MOVE.SWAP, carrierId: 'PL-1', unitId: 'A-1042-1' };
const PLATE: GantryStopJob = { ...HARVEST, kind: STOP_KIND.PLATE, move: GANTRY_MOVE.LOAD, carrierId: null, unitId: null };

const item = (kind: string, fields: Record<string, unknown>) => ({ itemKey: kind, payload: { kind, ...fields } });
const finished = (placed: string | null) => item('finished', { detail: { placedCarrierId: placed } });

describe('moveOf', () => {
  it('swaps on a harvest, loads a bare bed, and unloads when the harvest asks', () => {
    expect(moveOf(HARVEST)).toBe(GANTRY_MOVE.SWAP);
    expect(moveOf({ kind: STOP_KIND.HARVEST, move: null })).toBe(GANTRY_MOVE.SWAP);
    expect(moveOf(PLATE)).toBe(GANTRY_MOVE.LOAD);
    expect(moveOf({ ...HARVEST, move: GANTRY_MOVE.UNLOAD })).toBe(GANTRY_MOVE.UNLOAD);
  });
});

describe('moveDescription', () => {
  it('reads each action as a short sentence', () => {
    expect(moveDescription('gantry-01', HARVEST)).toBe('gantry-01 swaps the plate on PRN-001 for A-1042-1');
    expect(moveDescription('gantry-01', PLATE)).toBe('gantry-01 loads a plate on PRN-001');
    expect(moveDescription('gantry-01', { ...HARVEST, move: GANTRY_MOVE.UNLOAD, unitId: null })).toBe('gantry-01 unloads the plate from PRN-001');
  });
});

describe('moveHandoff', () => {
  it('parks a swap as a handoff to the gantry with the expected plate and the action as parameters', () => {
    const row = moveHandoff(KEY, GANTRY, HARVEST);
    expect(row).toMatchObject({ role: ROLE.GANTRY, type: Machines.ROW_TYPE.HANDOFF, subtype: GANTRY_STATE.WORKING, workflow_id: 'twin-gantry-01' });
    expect(row.metadata).toMatchObject({
      jobId: KEY, toMachine: 'gantry-01', fromMachine: null, recipeId: GANTRY_RECIPE, recipeVersion: '1', printer: 'PRN-001', unitId: 'A-1042-1',
      units: [{ unitId: 'A-1042-1', carrierId: 'PL-1' }],
      parameters: { action: GANTRY_MOVE.SWAP, targetMachineId: 'PRN-001', plateType: 'textured-pei' },
    });
    expect(row.signal_key).toBe(Machines.signalKeys.handoff(KEY, 0, 1));
  });

  it('lets the job stand in for the unit on a load, with no plate expected', () => {
    expect(moveHandoff(KEY, GANTRY, PLATE).metadata).toMatchObject({ units: [{ unitId: KEY, carrierId: null }], parameters: { action: GANTRY_MOVE.LOAD } });
  });
});

describe('readMove', () => {
  it('reads a finished swap: the plate seated, and the plate read at pick from the started item', () => {
    const wake = { matched: 'on:finished', $accumulated: [item('started', { carrierId: 'PL-READ' }), finished('PL-NEW')] };
    expect(readMove(wake, GANTRY_MOVE.SWAP, KEY)).toEqual({ ok: true, code: null, picked: 'PL-READ', placed: 'PL-NEW' });
  });

  it("reads the picked plate from the watch's seed when the start came before the watch opened", () => {
    const seed = item('seed', { lastJob: { jobId: KEY, event: 'started', carrierId: 'PL-SEED' } });
    expect(readMove({ $accumulated: [seed, finished('PL-NEW')] }, GANTRY_MOVE.SWAP, KEY).picked).toBe('PL-SEED');
  });

  it("leaves a seed of another job, or of another event, alone", () => {
    const otherJob = item('seed', { lastJob: { jobId: 'job-old', event: 'started', carrierId: 'PL-OLD' } });
    const otherEvent = item('seed', { lastJob: { jobId: KEY, event: 'finished', carrierId: 'PL-OLD' } });
    expect(readMove({ $accumulated: [otherJob, finished('PL-NEW')] }, GANTRY_MOVE.SWAP, KEY).picked).toBeNull();
    expect(readMove({ $accumulated: [otherEvent, finished('PL-NEW')] }, GANTRY_MOVE.SWAP, KEY).picked).toBeNull();
  });

  it('falls back to the TRAY_PICKED stage for the picked plate', () => {
    const stage = item('stage', { stage: GANTRY_EVENT.TRAY_PICKED, detail: { carrierId: 'PL-TRAY' } });
    expect(readMove({ $accumulated: [stage, finished('PL-NEW')] }, GANTRY_MOVE.SWAP, KEY).picked).toBe('PL-TRAY');
  });

  it('fails a finished swap or load that names no seated plate', () => {
    expect(readMove({ $accumulated: [finished(null)] }, GANTRY_MOVE.SWAP, KEY)).toMatchObject({ ok: false, code: GANTRY_FAIL.MOVE_FAILED, placed: null });
    expect(readMove({ $accumulated: [finished(null)] }, GANTRY_MOVE.LOAD, KEY).ok).toBe(false);
  });

  it('passes a finished unload that seats nothing', () => {
    expect(readMove({ $accumulated: [item('started', { carrierId: 'PL-1' }), finished(null)] }, GANTRY_MOVE.UNLOAD, KEY)).toEqual({ ok: true, code: null, picked: 'PL-1', placed: null });
  });

  it("fails a withdrawn action with the gantry's reason", () => {
    expect(readMove({ $accumulated: [item('withdrawn', { reason: GANTRY_FAIL.NO_PART_ON_BED })] }, GANTRY_MOVE.SWAP, KEY))
      .toEqual({ ok: false, code: GANTRY_FAIL.NO_PART_ON_BED, picked: null, placed: null });
  });

  it('fails an action the watch timed out on, or one with no ending', () => {
    expect(readMove(false, GANTRY_MOVE.SWAP, KEY)).toEqual({ ok: false, code: GANTRY_FAIL.MOVE_FAILED, picked: null, placed: null });
    expect(readMove({ $accumulated: [] }, GANTRY_MOVE.SWAP, KEY).code).toBe(GANTRY_FAIL.MOVE_FAILED);
  });
});
