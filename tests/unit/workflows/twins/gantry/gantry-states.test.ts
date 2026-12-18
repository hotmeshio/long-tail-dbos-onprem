import { describe, expect, it } from 'vitest';

import { GANTRY_MOVE, GANTRY_STATE, STOP_KIND } from '../../../../../src/modules/constants';
import { nextGantryState, type GantryStopJob, type GantryTwinState } from '../../../../../src/workflows/twins/gantry/gantry-states';

const { WAITING, WORKING, SERVICING, OFFLINE } = GANTRY_STATE;
const STOP: GantryStopJob = { needId: 'stop-3', serialNumber: 'PRN-003', machineId: 'p1s-03', position: 3, kind: STOP_KIND.HARVEST, move: GANTRY_MOVE.UNLOAD, carrierId: 'PLT-7', unitId: 'A-1042' };
const twin = (state: GantryTwinState['state'], overrides: Partial<GantryTwinState> = {}): GantryTwinState =>
  ({ state, position: 1, stop: null, code: null, note: null, ...overrides });

describe('nextGantryState', () => {
  it('ends the twin on a stop', () => {
    expect(nextGantryState(twin(WAITING), { kind: 'stop' })).toBeNull();
  });

  it('stays as it is when asked to wait again', () => {
    const working = twin(WORKING, { stop: STOP });
    expect(nextGantryState(working, { kind: 'again' })).toBe(working);
  });

  it('works the stop a broker bound to it while it waits', () => {
    expect(nextGantryState(twin(WAITING), { kind: 'bound', stop: STOP })).toEqual(twin(WORKING, { stop: STOP }));
  });

  it.each([WORKING, SERVICING, OFFLINE])('takes no stop while %s', (state) => {
    const busy = twin(state);
    expect(nextGantryState(busy, { kind: 'bound', stop: STOP })).toBe(busy);
  });

  it('waits at the printer it served after a good move', () => {
    expect(nextGantryState(twin(WORKING, { stop: STOP }), { kind: 'moved', ok: true })).toEqual(twin(WAITING, { position: 3 }));
  });

  it('goes to servicing at the printer it was sent to after a failed move', () => {
    expect(nextGantryState(twin(WORKING, { stop: STOP }), { kind: 'moved', ok: false })).toEqual(twin(SERVICING, { position: 3 }));
  });

  it('shows the code a failed move carried', () => {
    expect(nextGantryState(twin(WORKING, { stop: STOP }), { kind: 'moved', ok: false, code: 'GANTRY-JAM' })).toEqual(twin(SERVICING, { position: 3, code: 'GANTRY-JAM' }));
  });

  it('goes back to waiting when the bed had no part, since the printer is at fault', () => {
    expect(nextGantryState(twin(WORKING, { stop: STOP }), { kind: 'moved', ok: false, code: 'no-part-on-bed' })).toEqual(twin(WAITING, { position: 3 }));
  });

  it('goes back to waiting when the gantry never took the action, since nothing moved', () => {
    expect(nextGantryState(twin(WORKING, { stop: STOP }), { kind: 'moved', ok: false, code: 'gantry-action-lost' })).toEqual(twin(WAITING, { position: 3 }));
  });

  it('goes back to waiting when a warning failed only the action, since the gantry did not stop', () => {
    expect(nextGantryState(twin(WORKING, { stop: STOP }), { kind: 'moved', ok: false, code: 'PRINTER-DOOR', carryOn: true })).toEqual(twin(WAITING, { position: 3 }));
  });

  it('keeps its position when a move ends with no stop', () => {
    expect(nextGantryState(twin(WORKING), { kind: 'moved', ok: true })).toEqual(twin(WAITING));
  });

  it('goes to servicing on trouble, where it stood, and drops its stop', () => {
    expect(nextGantryState(twin(WORKING, { stop: STOP }), { kind: 'trouble' })).toEqual(twin(SERVICING));
  });

  it('waits again once serviced, and forgets why it stopped', () => {
    expect(nextGantryState(twin(SERVICING, { position: 2, code: 'offline' }), { kind: 'serviced' })).toEqual(twin(WAITING, { position: 2 }));
  });

  it('goes offline where it waits, and waits again once it is seen', () => {
    expect(nextGantryState(twin(WAITING, { position: 2 }), { kind: 'offline' })).toEqual(twin(OFFLINE, { position: 2 }));
    expect(nextGantryState(twin(OFFLINE, { position: 2 }), { kind: 'online' })).toEqual(twin(WAITING, { position: 2 }));
  });

  it('goes to servicing with the reason once it has stayed offline', () => {
    expect(nextGantryState(twin(OFFLINE), { kind: 'trouble', code: 'offline' })).toEqual(twin(SERVICING, { code: 'offline' }));
  });

  it.each([WORKING, SERVICING])('keeps its state on presence news while %s', (state) => {
    const busy = twin(state);
    expect(nextGantryState(busy, { kind: 'offline' })).toBe(busy);
    expect(nextGantryState(busy, { kind: 'online' })).toBe(busy);
  });

  it('takes the plate type the person signed it back with, and keeps it through its actions', () => {
    const twin = { state: GANTRY_STATE.SERVICING, position: 2, stop: null, code: 'jam', note: null, plateType: 'textured-pei' };
    const serviced = nextGantryState(twin, { kind: 'serviced', plateType: 'smooth-pei' })!;
    expect(serviced).toMatchObject({ state: GANTRY_STATE.WAITING, plateType: 'smooth-pei' });
    expect(nextGantryState(serviced, { kind: 'serviced' })!.plateType).toBe('smooth-pei');
    expect(nextGantryState({ ...serviced, state: GANTRY_STATE.WORKING }, { kind: 'moved', ok: true })!.plateType).toBe('smooth-pei');
  });
});
